"""Store firmware JSON Lines in a local SQLite database."""

import argparse
import logging
import re
import sqlite3
from collections.abc import Iterator, Mapping, Sequence
from contextlib import closing, contextmanager
from dataclasses import dataclass
from itertools import pairwise
from pathlib import Path
from typing import Any
from uuid import NAMESPACE_URL, uuid5

from psycopg import Connection, Cursor

from firmware.convert_readings import (
    EXIT_FAILURE,
    EXIT_SUCCESS,
    REQUIRED_FIELDS,
    STREAM_PATH,
    ReadingRecord,
    convert_reading,
    convert_stream,
    open_input,
    parse_input_arguments,
)

logger = logging.getLogger(__name__)

READING_SCHEMA = """
    device_id TEXT NOT NULL,
    sample_id TEXT NOT NULL,
    processed_at_utc TEXT NOT NULL,
    version INTEGER NOT NULL,
    sequence BIGINT NOT NULL,
    uptime_ms BIGINT NOT NULL,
    temperature_c DOUBLE PRECISION,
    broadband_counts INTEGER,
    infrared_counts INTEGER,
    gain BIGINT NOT NULL,
    integration_ms BIGINT NOT NULL,
    raw_adc BIGINT,
    voltage_mv DOUBLE PRECISION
"""

CREATE_SAMPLE_METADATA_TABLE = """
CREATE TABLE IF NOT EXISTS sample_metadata (
    device_id TEXT NOT NULL,
    sample_id TEXT NOT NULL,
    display_name TEXT NOT NULL,
    recorded_at_utc TEXT NOT NULL,
    is_simulated INTEGER NOT NULL CHECK (is_simulated IN (0, 1)),
    PRIMARY KEY (device_id, sample_id)
)
"""

CREATE_SAMPLE_RATINGS_TABLE = """
CREATE TABLE IF NOT EXISTS sample_ratings (
    device_id TEXT NOT NULL,
    sample_id TEXT NOT NULL,
    rating INTEGER NOT NULL CHECK (rating IN (1, 2, 3, 4, 5, 6, 7, 8, 9, 10)),
    PRIMARY KEY (device_id, sample_id)
)
"""

READING_COLUMNS = """
    device_id, sample_id, processed_at_utc, version, sequence, uptime_ms,
    temperature_c, broadband_counts, infrared_counts, gain, integration_ms,
    raw_adc, voltage_mv
"""

READING_VALUES = """
    :device_id, :sample_id, :processed_at_utc, :version, :sequence, :uptime_ms,
    :temperature_c, :broadband_counts, :infrared_counts, :gain, :integration_ms,
    :raw_adc, :voltage_mv
"""

INSERT_READING = f"INSERT INTO readings ({READING_COLUMNS}) VALUES ({READING_VALUES})"
INSERT_LIVE_READING = (
    f"INSERT INTO live_readings ({READING_COLUMNS}) VALUES ({READING_VALUES})"
)
TEMPERATURE_WINDOW_READINGS = 120
LIVE_RETENTION_READINGS = 600
MAX_READING_ID = (1 << 63) - 1
NAMED_PARAMETER = re.compile(r":([a-z_]+)")
ReadingRow = sqlite3.Row | dict[str, Any]


@dataclass(frozen=True)
class SampleSummary:
    """A sample is identified by both its device and its supplied sample ID."""

    device_id: str
    sample_id: str
    reading_count: int
    latest_reading_id: int
    display_name: str
    recorded_at_utc: str | None
    is_simulated: bool
    latest_processed_at_utc: str
    rating: int | None = None


@dataclass(frozen=True)
class StoredReading:
    """A validated record and its database insertion ID."""

    reading_id: int
    record: ReadingRecord
    display_name: str | None = None
    recorded_at_utc: str | None = None
    is_simulated: bool = False
    rating: int | None = None


@dataclass(frozen=True)
class TemperaturePoint:
    """Elapsed time within one uninterrupted window of measurements."""

    elapsed_ms: int
    temperature_c: float | None


@dataclass(frozen=True)
class LiveWindow:
    latest: StoredReading | None
    temperatures: list[TemperaturePoint]


def _reading_record(row: ReadingRow) -> ReadingRecord:
    return {
        **convert_reading({field: row[field] for field in REQUIRED_FIELDS}),
        "device_id": row["device_id"],
        "sample_id": row["sample_id"],
        "processed_at_utc": row["processed_at_utc"],
    }


def _continuous_window(rows: Sequence[ReadingRow]) -> Sequence[ReadingRow]:
    """Return the latest segment in time order, stopping at a sensor restart."""
    for index, (newer, older) in enumerate(pairwise(rows), start=1):
        if (
            older["uptime_ms"] >= newer["uptime_ms"]
            or older["sequence"] >= newer["sequence"]
        ):
            return rows[:index][::-1]
    return rows[::-1]


def _temperature_points(rows: Sequence[ReadingRow]) -> list[TemperaturePoint]:
    if not rows:
        return []
    start_ms = rows[0]["uptime_ms"]
    return [
        TemperaturePoint(row["uptime_ms"] - start_ms, row["temperature_c"])
        for row in rows
    ]


class ReadingStore:
    """Persist saved brews and a bounded sensor window."""

    def __init__(
        self, connection: sqlite3.Connection | Connection[dict[str, Any]]
    ) -> None:
        self._connection = connection

    def _execute(
        self,
        query: str,
        parameters: Sequence[object] | Mapping[str, object] = (),
    ) -> sqlite3.Cursor | Cursor[dict[str, Any]]:
        if isinstance(self._connection, Connection):
            # Translate bind markers in the store's SQL. Values stay bound by psycopg.
            query = NAMED_PARAMETER.sub(r"%(\1)s", query.replace("?", "%s"))
            return self._connection.execute(query, parameters)
        cursor = self._connection.cursor()
        cursor.row_factory = sqlite3.Row
        return cursor.execute(query, parameters)

    @contextmanager
    def _transaction(self) -> Iterator[None]:
        transaction = (
            self._connection.transaction()
            if isinstance(self._connection, Connection)
            else self._connection
        )
        with transaction:
            yield

    def initialize(self) -> None:
        """Create storage without rewriting existing measurements."""
        reading_id = "INTEGER PRIMARY KEY"
        live_id = "INTEGER PRIMARY KEY AUTOINCREMENT"
        if isinstance(self._connection, Connection):
            reading_id = live_id = "BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY"
        with self._transaction():
            self._execute(
                f"CREATE TABLE IF NOT EXISTS readings (id {reading_id}, {READING_SCHEMA})"
            )
            self._execute(
                f"CREATE TABLE IF NOT EXISTS live_readings (id {live_id}, {READING_SCHEMA})"
            )
            self._execute(CREATE_SAMPLE_METADATA_TABLE)
            self._execute(CREATE_SAMPLE_RATINGS_TABLE)
            self._execute(
                "CREATE INDEX IF NOT EXISTS readings_sample_id "
                "ON readings (device_id, sample_id, id)"
            )
            self._execute(
                "CREATE INDEX IF NOT EXISTS live_readings_sample_id "
                "ON live_readings (device_id, sample_id, id)"
            )

    def insert(self, reading: ReadingRecord) -> None:
        """Commit one reading from a saved capture."""
        with self._transaction():
            self._insert_reading(reading)

    def insert_live(self, reading: ReadingRecord) -> None:
        """Keep the latest sensor input available to poll and save."""
        with self._transaction():
            if isinstance(self._connection, Connection):
                self._execute("LOCK TABLE live_readings IN SHARE ROW EXCLUSIVE MODE")
            reading_id = self._insert_reading(reading, statement=INSERT_LIVE_READING)
            self._execute(
                "DELETE FROM live_readings WHERE id <= ?",
                (reading_id - LIVE_RETENTION_READINGS,),
            )

    def _insert_reading(
        self, reading: ReadingRecord, *, statement: str = INSERT_READING
    ) -> int:
        parameters = {**reading, **reading["light"], **reading["tds"]}
        if isinstance(self._connection, Connection):
            row = self._execute(statement + " RETURNING id", parameters).fetchone()
            if row is None:
                raise sqlite3.DatabaseError("Reading insertion did not return an ID")
            return row["id"]
        cursor = self._connection.execute(statement, parameters)
        if cursor.lastrowid is None:
            raise sqlite3.DatabaseError("Reading insertion did not return an ID")
        return cursor.lastrowid

    def insert_simulated(self, reading: ReadingRecord, name: str) -> SampleSummary:
        """Commit the named simulation and its measurement atomically."""
        with self._transaction():
            return self._insert_named_sample([reading], name, is_simulated=True)

    def save_bluetooth_sample(self, reading: ReadingRecord, name: str) -> SampleSummary:
        """Commit a phone-captured snapshot once, including across concurrent retries."""
        with self._transaction():
            self._lock_sample_save()
            existing = self.list_samples(
                1, 0, sample=(reading["device_id"], reading["sample_id"])
            )
            if existing:
                return existing[0]
            return self._insert_named_sample([reading], name, is_simulated=False)

    def _insert_named_sample(
        self, readings: Sequence[ReadingRecord], name: str, *, is_simulated: bool
    ) -> SampleSummary:
        latest = readings[-1]
        self._execute(
            "INSERT INTO sample_metadata "
            "(device_id, sample_id, display_name, recorded_at_utc, is_simulated) "
            "VALUES (?, ?, ?, ?, ?)",
            (
                latest["device_id"],
                latest["sample_id"],
                name,
                latest["processed_at_utc"],
                int(is_simulated),
            ),
        )
        for reading in readings[:-1]:
            self._insert_reading(reading)
        latest_reading_id = self._insert_reading(latest)
        return SampleSummary(
            device_id=latest["device_id"],
            sample_id=latest["sample_id"],
            reading_count=len(readings),
            latest_reading_id=latest_reading_id,
            display_name=name,
            recorded_at_utc=latest["processed_at_utc"],
            is_simulated=is_simulated,
            latest_processed_at_utc=latest["processed_at_utc"],
        )

    def save_live_sample(
        self, device_id: str, reading_id: int, name: str
    ) -> SampleSummary | None:
        """Copy the requested snapshot and its preceding window into history."""
        sample_id = str(uuid5(NAMESPACE_URL, f"urn:brew:live-reading:{reading_id}"))
        with self._transaction():
            # Serialize retries with the lookup and protect the window from pruning.
            self._lock_sample_save()
            if isinstance(self._connection, Connection):
                self._execute("LOCK TABLE live_readings IN SHARE MODE")
            existing = self.list_samples(1, 0, sample=(device_id, sample_id))
            if existing:
                return existing[0]

            rows = self._window_rows(
                "SELECT * FROM live_readings WHERE id <= ? AND (device_id, sample_id) = "
                "(SELECT device_id, sample_id FROM live_readings WHERE id = ? AND device_id = ?) "
                "ORDER BY id DESC LIMIT ?",
                (reading_id, reading_id, device_id, TEMPERATURE_WINDOW_READINGS),
            )
            if not rows:
                return None
            readings: list[ReadingRecord] = [
                {**_reading_record(row), "sample_id": sample_id} for row in rows
            ]
            return self._insert_named_sample(readings, name, is_simulated=False)

    def _lock_sample_save(self) -> None:
        if isinstance(self._connection, Connection):
            self._execute("LOCK TABLE sample_metadata IN SHARE ROW EXCLUSIVE MODE")
        else:
            self._execute("BEGIN IMMEDIATE")

    def live_window(self) -> LiveWindow:
        """Read the most recently reporting device and its latest capture window."""
        rows = self._window_rows(
            "SELECT * FROM live_readings WHERE (device_id, sample_id) = "
            "(SELECT device_id, sample_id FROM live_readings ORDER BY id DESC LIMIT 1) "
            "ORDER BY id DESC LIMIT ?",
            (TEMPERATURE_WINDOW_READINGS,),
        )
        if not rows:
            return LiveWindow(None, [])
        latest = rows[-1]
        return LiveWindow(
            StoredReading(latest["id"], _reading_record(latest)),
            _temperature_points(rows),
        )

    def sample_temperatures(self, stored: StoredReading) -> list[TemperaturePoint]:
        """Use the same snapshot as the profile to end the plotted window."""
        rows = self._window_rows(
            "SELECT sequence, uptime_ms, temperature_c FROM readings "
            "WHERE device_id = ? AND sample_id = ? AND id <= ? ORDER BY id DESC LIMIT ?",
            (
                stored.record["device_id"],
                stored.record["sample_id"],
                stored.reading_id,
                TEMPERATURE_WINDOW_READINGS,
            ),
        )
        return _temperature_points(rows)

    def _window_rows(
        self, query: str, parameters: tuple[str | int, ...]
    ) -> Sequence[ReadingRow]:
        return _continuous_window(self._execute(query, parameters).fetchall())

    def check_available(self) -> None:
        """Verify the readings table is accessible without scanning history."""
        self._execute("SELECT id FROM readings LIMIT 1").fetchone()

    def set_rating(self, device_id: str, sample_id: str, rating: int) -> bool:
        """Set a score only for a brew with saved readings."""
        with self._transaction():
            result = self._execute(
                """
                INSERT INTO sample_ratings (device_id, sample_id, rating)
                SELECT ?, ?, ?
                WHERE EXISTS (
                    SELECT 1 FROM readings WHERE device_id = ? AND sample_id = ?
                )
                ON CONFLICT (device_id, sample_id)
                DO UPDATE SET rating = excluded.rating
                """,
                (device_id, sample_id, rating, device_id, sample_id),
            )
            return result.rowcount == 1

    def list_samples(
        self, limit: int, offset: int, *, sample: tuple[str, str] | None = None
    ) -> list[SampleSummary]:
        """List samples by most recent insertion, with bounded pagination."""
        sample_filter = "WHERE device_id = ? AND sample_id = ?" if sample else ""
        rows = self._execute(
            f"""
            WITH sample_groups AS (
                SELECT COUNT(*) AS reading_count, MAX(id) AS latest_id
                FROM readings {sample_filter}
                GROUP BY device_id, sample_id
                ORDER BY latest_id DESC LIMIT ? OFFSET ?
            )
            SELECT r.device_id, r.sample_id, g.reading_count, g.latest_id,
                r.processed_at_utc, COALESCE(m.display_name, r.sample_id) AS display_name,
                m.recorded_at_utc, COALESCE(m.is_simulated, 0) AS is_simulated, s.rating
            FROM sample_groups g JOIN readings r ON r.id = g.latest_id
            LEFT JOIN sample_metadata m ON r.device_id = m.device_id AND r.sample_id = m.sample_id
            LEFT JOIN sample_ratings s ON r.device_id = s.device_id AND r.sample_id = s.sample_id
            ORDER BY g.latest_id DESC
            """,
            (*(sample or ()), limit, offset),
        ).fetchall()
        return [
            SampleSummary(
                device_id=row["device_id"],
                sample_id=row["sample_id"],
                reading_count=row["reading_count"],
                latest_reading_id=row["latest_id"],
                display_name=row["display_name"],
                recorded_at_utc=row["recorded_at_utc"],
                is_simulated=bool(row["is_simulated"]),
                latest_processed_at_utc=row["processed_at_utc"],
                rating=row["rating"],
            )
            for row in rows
        ]

    def snapshot(
        self, device_id: str, sample_id: str, *, reading_id: int | None = None
    ) -> StoredReading | None:
        """Return a pinned or latest snapshot, including unavailable measurements.

        Insertion order remains defined across device restarts and imported
        captures; sequence and uptime alone cannot establish that order.
        """
        query = (
            "SELECT r.*, m.display_name, m.recorded_at_utc, "
            "COALESCE(m.is_simulated, 0) AS is_simulated, s.rating "
            "FROM readings r LEFT JOIN sample_metadata m "
            "ON r.device_id = m.device_id AND r.sample_id = m.sample_id "
            "LEFT JOIN sample_ratings s ON r.device_id = s.device_id AND r.sample_id = s.sample_id "
            "WHERE r.device_id = ? AND r.sample_id = ?"
        )
        parameters: tuple[str | int, ...] = (device_id, sample_id)
        if reading_id is not None:
            query += " AND r.id = ?"
            parameters += (reading_id,)
        row = self._execute(
            query + " ORDER BY r.id DESC LIMIT 1", parameters
        ).fetchone()
        if row is None:
            return None
        return StoredReading(
            reading_id=row["id"],
            record=_reading_record(row),
            display_name=row["display_name"],
            recorded_at_utc=row["recorded_at_utc"],
            is_simulated=bool(row["is_simulated"]),
            rating=row["rating"],
        )


def main(argv: Sequence[str] | None = None) -> int:
    """Save a firmware capture and return a CLI exit status."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--database",
        required=True,
        type=Path,
        help="SQLite database file to create or open",
    )
    parser.add_argument(
        "--live",
        action="store_true",
        help="Buffer readings from a running sensor producer on stdin",
    )
    args = parse_input_arguments(parser, argv)
    if args.live and args.input != STREAM_PATH:
        parser.error(
            "--live takes a sensor stream on stdin; use --input for a saved capture"
        )
    try:
        with (
            open_input(args.input) as source,
            closing(sqlite3.connect(args.database)) as connection,
        ):
            store = ReadingStore(connection)
            store.initialize()
            write_reading = store.insert_live if args.live else store.insert
            rejected = convert_stream(
                source, write_reading, args.device_id, args.sample_id
            )
    except (OSError, UnicodeError, sqlite3.Error) as error:
        logger.error("Could not store readings in %s: %s", args.database, error)
        return EXIT_FAILURE
    return EXIT_FAILURE if rejected else EXIT_SUCCESS


if __name__ == "__main__":
    raise SystemExit(main())

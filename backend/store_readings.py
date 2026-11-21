"""Store firmware JSON Lines in a local SQLite database."""

import argparse
import logging
import sqlite3
from collections.abc import Sequence
from contextlib import closing
from dataclasses import dataclass
from pathlib import Path

from firmware.convert_readings import (
    EXIT_FAILURE,
    EXIT_SUCCESS,
    REQUIRED_FIELDS,
    ReadingRecord,
    convert_reading,
    convert_stream,
    open_input,
    parse_input_arguments,
)

logger = logging.getLogger(__name__)

CREATE_READINGS_TABLE = """
CREATE TABLE IF NOT EXISTS readings (
    id INTEGER PRIMARY KEY,
    device_id TEXT NOT NULL,
    sample_id TEXT NOT NULL,
    processed_at_utc TEXT NOT NULL,
    version INTEGER NOT NULL,
    sequence INTEGER NOT NULL,
    uptime_ms INTEGER NOT NULL,
    temperature_c REAL,
    broadband_counts INTEGER,
    infrared_counts INTEGER,
    gain INTEGER NOT NULL,
    integration_ms INTEGER NOT NULL,
    raw_adc INTEGER,
    voltage_mv REAL
)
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

INSERT_READING = """
INSERT INTO readings (
    device_id, sample_id, processed_at_utc, version, sequence, uptime_ms,
    temperature_c, broadband_counts, infrared_counts, gain, integration_ms,
    raw_adc, voltage_mv
) VALUES (
    :device_id, :sample_id, :processed_at_utc, :version, :sequence, :uptime_ms,
    :temperature_c, :broadband_counts, :infrared_counts, :gain, :integration_ms,
    :raw_adc, :voltage_mv
)
"""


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


@dataclass(frozen=True)
class StoredReading:
    """A validated record and its database insertion ID."""

    reading_id: int
    record: ReadingRecord
    display_name: str | None = None
    recorded_at_utc: str | None = None
    is_simulated: bool = False


class ReadingStore:
    """Write validated readings using an open SQLite connection."""

    def __init__(self, connection: sqlite3.Connection) -> None:
        self._connection = connection

    def initialize(self) -> None:
        """Create the readings table on first use."""
        self._connection.execute(CREATE_READINGS_TABLE)
        self._connection.execute(CREATE_SAMPLE_METADATA_TABLE)
        self._connection.execute(
            "CREATE INDEX IF NOT EXISTS readings_sample_id "
            "ON readings (device_id, sample_id, id)"
        )

    def insert(self, reading: ReadingRecord) -> None:
        """Commit one reading so it survives the end of a live capture."""
        with self._connection:
            self._insert_reading(reading)

    def _insert_reading(self, reading: ReadingRecord) -> int:
        cursor = self._connection.execute(
            INSERT_READING, {**reading, **reading["light"], **reading["tds"]}
        )
        if cursor.lastrowid is None:
            raise sqlite3.DatabaseError("Reading insertion did not return an ID")
        return cursor.lastrowid

    def insert_simulated(self, reading: ReadingRecord, name: str) -> SampleSummary:
        """Commit the named simulation and its measurement atomically."""
        with self._connection:
            self._connection.execute(
                "INSERT INTO sample_metadata "
                "(device_id, sample_id, display_name, recorded_at_utc, is_simulated) "
                "VALUES (?, ?, ?, ?, 1)",
                (
                    reading["device_id"],
                    reading["sample_id"],
                    name,
                    reading["processed_at_utc"],
                ),
            )
            reading_id = self._insert_reading(reading)
        return SampleSummary(
            device_id=reading["device_id"],
            sample_id=reading["sample_id"],
            reading_count=1,
            latest_reading_id=reading_id,
            display_name=name,
            recorded_at_utc=reading["processed_at_utc"],
            is_simulated=True,
        )

    def check_available(self) -> None:
        """Verify the readings table is accessible without scanning history."""
        self._connection.execute("SELECT id FROM readings LIMIT 1").fetchone()

    def list_samples(self, limit: int, offset: int) -> list[SampleSummary]:
        """List samples by most recent insertion, with bounded pagination."""
        cursor = self._connection.cursor()
        cursor.row_factory = sqlite3.Row
        rows = cursor.execute(
            "SELECT r.device_id, r.sample_id, COUNT(*) AS reading_count, "
            "MAX(r.id) AS latest_id, COALESCE(m.display_name, r.sample_id) AS display_name, "
            "m.recorded_at_utc, COALESCE(m.is_simulated, 0) AS is_simulated "
            "FROM readings r LEFT JOIN sample_metadata m "
            "ON r.device_id = m.device_id AND r.sample_id = m.sample_id "
            "GROUP BY r.device_id, r.sample_id "
            "ORDER BY latest_id DESC LIMIT ? OFFSET ?",
            (limit, offset),
        )
        return [
            SampleSummary(
                device_id=row["device_id"],
                sample_id=row["sample_id"],
                reading_count=row["reading_count"],
                latest_reading_id=row["latest_id"],
                display_name=row["display_name"],
                recorded_at_utc=row["recorded_at_utc"],
                is_simulated=bool(row["is_simulated"]),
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
        cursor = self._connection.cursor()
        cursor.row_factory = sqlite3.Row
        query = (
            "SELECT r.*, m.display_name, m.recorded_at_utc, "
            "COALESCE(m.is_simulated, 0) AS is_simulated "
            "FROM readings r LEFT JOIN sample_metadata m "
            "ON r.device_id = m.device_id AND r.sample_id = m.sample_id "
            "WHERE r.device_id = ? AND r.sample_id = ?"
        )
        parameters: tuple[str | int, ...] = (device_id, sample_id)
        if reading_id is not None:
            query += " AND r.id = ?"
            parameters += (reading_id,)
        row = cursor.execute(
            query + " ORDER BY r.id DESC LIMIT 1", parameters
        ).fetchone()
        if row is None:
            return None
        converted = convert_reading({field: row[field] for field in REQUIRED_FIELDS})
        record: ReadingRecord = {
            **converted,
            "device_id": row["device_id"],
            "sample_id": row["sample_id"],
            "processed_at_utc": row["processed_at_utc"],
        }
        return StoredReading(
            reading_id=row["id"],
            record=record,
            display_name=row["display_name"],
            recorded_at_utc=row["recorded_at_utc"],
            is_simulated=bool(row["is_simulated"]),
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
    args = parse_input_arguments(parser, argv)
    try:
        with (
            open_input(args.input) as source,
            closing(sqlite3.connect(args.database)) as connection,
        ):
            store = ReadingStore(connection)
            store.initialize()
            rejected = convert_stream(
                source, store.insert, args.device_id, args.sample_id
            )
    except (OSError, UnicodeError, sqlite3.Error) as error:
        logger.error("Could not store readings in %s: %s", args.database, error)
        return EXIT_FAILURE
    return EXIT_FAILURE if rejected else EXIT_SUCCESS


if __name__ == "__main__":
    raise SystemExit(main())

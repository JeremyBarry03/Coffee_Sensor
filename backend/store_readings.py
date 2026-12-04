"""Persist coffee readings in Postgres and ingest firmware JSON Lines."""

import argparse
import logging
from collections.abc import Sequence
from dataclasses import dataclass
from itertools import pairwise
from typing import Any
from uuid import NAMESPACE_URL, uuid5

from psycopg import Connection, DatabaseError
from psycopg import Error as PostgresError

from backend.database import connect_database, get_database_url
from backend.tds import (
    REFERENCE_DEVICE_ID,
    REFERENCE_DILUTIONS,
    REFERENCE_SAMPLE_ID,
    REFERENCE_TDS_FRACTION,
    SATURATED_BROADBAND_COUNTS,
    WATER_SAMPLE_ID,
    OpticalTdsCalibration,
    Tds,
    estimate_tds,
)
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

MAX_SAMPLE_NOTES_LENGTH = 2000
CREATE_SAMPLE_NOTES_TABLE = f"""
CREATE TABLE IF NOT EXISTS sample_notes (
    device_id TEXT NOT NULL,
    sample_id TEXT NOT NULL,
    notes TEXT NOT NULL CHECK (char_length(notes) <= {MAX_SAMPLE_NOTES_LENGTH}),
    PRIMARY KEY (device_id, sample_id)
)
"""

CREATE_TDS_REFERENCES_TABLE = """
CREATE TABLE IF NOT EXISTS tds_references (
    device_id TEXT NOT NULL,
    sample_id TEXT NOT NULL,
    tds_fraction DOUBLE PRECISION NOT NULL CHECK (tds_fraction BETWEEN 0 AND 1),
    PRIMARY KEY (device_id, sample_id),
    FOREIGN KEY (device_id, sample_id) REFERENCES sample_metadata ON DELETE CASCADE
)
"""

CREATE_TDS_DILUTIONS_TABLE = """
CREATE TABLE IF NOT EXISTS tds_dilutions (
    device_id TEXT NOT NULL,
    sample_id TEXT NOT NULL,
    reference_sample_id TEXT NOT NULL,
    coffee_fraction DOUBLE PRECISION NOT NULL CHECK (coffee_fraction BETWEEN 0 AND 1),
    PRIMARY KEY (device_id, sample_id),
    FOREIGN KEY (device_id, sample_id) REFERENCES sample_metadata ON DELETE CASCADE,
    FOREIGN KEY (device_id, reference_sample_id) REFERENCES tds_references ON DELETE CASCADE
)
"""

TDS_COLUMNS = "t.tds_fraction AS reference_tds_fraction, d.coffee_fraction"
TDS_JOINS = """
LEFT JOIN tds_dilutions d ON r.device_id = d.device_id AND r.sample_id = d.sample_id
LEFT JOIN tds_references t ON d.device_id = t.device_id AND d.reference_sample_id = t.sample_id
"""

READING_COLUMNS = """
    device_id, sample_id, processed_at_utc, version, sequence, uptime_ms,
    temperature_c, broadband_counts, infrared_counts, gain, integration_ms,
    raw_adc, voltage_mv
"""

READING_VALUES = """
    %(device_id)s, %(sample_id)s, %(processed_at_utc)s, %(version)s, %(sequence)s,
    %(uptime_ms)s, %(temperature_c)s, %(broadband_counts)s, %(infrared_counts)s,
    %(gain)s, %(integration_ms)s, %(raw_adc)s, %(voltage_mv)s
"""

INSERT_READING = f"INSERT INTO readings ({READING_COLUMNS}) VALUES ({READING_VALUES})"
INSERT_LIVE_READING = (
    f"INSERT INTO live_readings ({READING_COLUMNS}) VALUES ({READING_VALUES})"
)
TEMPERATURE_WINDOW_READINGS = 120
LIVE_RETENTION_READINGS = 600
MAX_READING_ID = (1 << 63) - 1
ReadingRow = dict[str, Any]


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
    tds: Tds | None = None


@dataclass(frozen=True)
class RatedBrew:
    device_id: str
    sample_id: str
    reading_id: int
    rating: int
    temperature_c: float | None
    broadband_counts: int | None = None
    infrared_counts: int | None = None
    voltage_mv: float | None = None
    gain: int | None = None
    integration_ms: int | None = None


@dataclass(frozen=True)
class StoredReading:
    """A validated record and its database insertion ID."""

    reading_id: int
    record: ReadingRecord
    display_name: str | None = None
    recorded_at_utc: str | None = None
    is_simulated: bool = False
    rating: int | None = None
    notes: str = ""
    tds: Tds | None = None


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


def _sample_tds(
    row: ReadingRow, calibration: OpticalTdsCalibration | None
) -> Tds | None:
    assigned = estimate_tds(
        is_simulated=bool(row["is_simulated"]),
        broadband_counts=row["broadband_counts"],
        reference_tds_fraction=row["reference_tds_fraction"],
        coffee_fraction=row["coffee_fraction"],
    )
    if (
        assigned is not None
        or calibration is None
        or row["device_id"] != REFERENCE_DEVICE_ID
    ):
        return assigned
    return calibration.estimate(
        row["broadband_counts"], row["gain"], row["integration_ms"]
    )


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

    def __init__(self, connection: Connection[ReadingRow]) -> None:
        self._connection = connection

    def initialize(self) -> None:
        """Create storage without rewriting existing measurements."""
        reading_id = "BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY"
        with self._connection.transaction():
            # The API and importer may both start against an empty database.
            self._connection.execute(
                "SELECT pg_advisory_xact_lock(hashtext('coffee_sensor.initialize'))"
            )
            self._connection.execute(
                f"CREATE TABLE IF NOT EXISTS readings (id {reading_id}, {READING_SCHEMA})"
            )
            self._connection.execute(
                f"CREATE TABLE IF NOT EXISTS live_readings (id {reading_id}, {READING_SCHEMA})"
            )
            self._connection.execute(CREATE_SAMPLE_METADATA_TABLE)
            self._connection.execute(CREATE_SAMPLE_RATINGS_TABLE)
            self._connection.execute(CREATE_SAMPLE_NOTES_TABLE)
            self._connection.execute(CREATE_TDS_REFERENCES_TABLE)
            self._connection.execute(CREATE_TDS_DILUTIONS_TABLE)
            self._connection.execute(
                "CREATE INDEX IF NOT EXISTS tds_dilutions_reference "
                "ON tds_dilutions (device_id, reference_sample_id)"
            )
            self._seed_tds_references()
            self._connection.execute(
                "CREATE INDEX IF NOT EXISTS readings_sample_id "
                "ON readings (device_id, sample_id, id)"
            )
            self._connection.execute(
                "CREATE INDEX IF NOT EXISTS live_readings_sample_id "
                "ON live_readings (device_id, sample_id, id)"
            )

    def _seed_tds_references(self) -> None:
        """Backfill the known samples without replacing stored assumptions."""
        self._connection.execute(
            """
            INSERT INTO tds_references (device_id, sample_id, tds_fraction)
            SELECT device_id, sample_id, %s FROM sample_metadata
            WHERE device_id = %s AND sample_id = %s AND is_simulated = 0
            ON CONFLICT (device_id, sample_id) DO NOTHING
            """,
            (REFERENCE_TDS_FRACTION, REFERENCE_DEVICE_ID, REFERENCE_SAMPLE_ID),
        )
        with self._connection.cursor() as cursor:
            cursor.executemany(
                """
                INSERT INTO tds_dilutions (device_id, sample_id, reference_sample_id, coffee_fraction)
                SELECT m.device_id, m.sample_id, t.sample_id, %s
                FROM sample_metadata m JOIN tds_references t ON m.device_id = t.device_id
                WHERE t.sample_id = %s AND m.device_id = %s AND m.sample_id = %s
                    AND m.is_simulated = 0
                ON CONFLICT (device_id, sample_id) DO NOTHING
                """,
                [
                    (
                        coffee_fraction,
                        REFERENCE_SAMPLE_ID,
                        REFERENCE_DEVICE_ID,
                        sample_id,
                    )
                    for sample_id, coffee_fraction in REFERENCE_DILUTIONS
                ],
            )

    def insert(self, reading: ReadingRecord) -> None:
        """Commit one reading from a saved capture."""
        with self._connection.transaction():
            self._insert_reading(reading)

    def _optical_tds_calibration(self) -> OpticalTdsCalibration | None:
        """Use the stored water and coffee snapshots with matching optical settings."""
        row = self._connection.execute(
            """
            SELECT t.tds_fraction, coffee.broadband_counts AS coffee_counts,
                water.broadband_counts AS water_counts, coffee.gain, coffee.integration_ms
            FROM tds_references t
            JOIN tds_dilutions d ON d.device_id = t.device_id AND d.reference_sample_id = t.sample_id
                AND d.sample_id = %s AND d.coffee_fraction = 0
            CROSS JOIN LATERAL (
                SELECT broadband_counts, gain, integration_ms FROM readings
                WHERE device_id = t.device_id AND sample_id = t.sample_id ORDER BY id DESC LIMIT 1
            ) coffee
            CROSS JOIN LATERAL (
                SELECT broadband_counts, gain, integration_ms FROM readings
                WHERE device_id = d.device_id AND sample_id = d.sample_id ORDER BY id DESC LIMIT 1
            ) water
            WHERE t.device_id = %s AND t.sample_id = %s
                AND coffee.gain = water.gain AND coffee.integration_ms = water.integration_ms
                AND coffee.broadband_counts >= 0 AND coffee.broadband_counts < water.broadband_counts
                AND water.broadband_counts < %s
            """,
            (
                WATER_SAMPLE_ID,
                REFERENCE_DEVICE_ID,
                REFERENCE_SAMPLE_ID,
                SATURATED_BROADBAND_COUNTS,
            ),
        ).fetchone()
        return OpticalTdsCalibration(**row) if row is not None else None

    def insert_live(self, reading: ReadingRecord) -> None:
        """Keep the latest sensor input available to poll and save."""
        with self._connection.transaction():
            self._connection.execute(
                "LOCK TABLE live_readings IN SHARE ROW EXCLUSIVE MODE"
            )
            reading_id = self._insert_reading(reading, statement=INSERT_LIVE_READING)
            self._connection.execute(
                "DELETE FROM live_readings WHERE id <= %s",
                (reading_id - LIVE_RETENTION_READINGS,),
            )

    def _insert_reading(
        self, reading: ReadingRecord, *, statement: str = INSERT_READING
    ) -> int:
        parameters = {**reading, **reading["light"], **reading["tds"]}
        row = self._connection.execute(
            statement + " RETURNING id", parameters
        ).fetchone()
        if row is None:
            raise DatabaseError("Reading insertion did not return an ID")
        return row["id"]

    def insert_simulated(self, reading: ReadingRecord, name: str) -> SampleSummary:
        """Commit the named simulation and its measurement atomically."""
        with self._connection.transaction():
            return self._insert_named_sample([reading], name, is_simulated=True)

    def save_bluetooth_sample(self, reading: ReadingRecord, name: str) -> SampleSummary:
        """Commit a phone-captured snapshot once, including across concurrent retries."""
        with self._connection.transaction():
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
        self._connection.execute(
            "INSERT INTO sample_metadata "
            "(device_id, sample_id, display_name, recorded_at_utc, is_simulated) "
            "VALUES (%s, %s, %s, %s, %s)",
            (
                latest["device_id"],
                latest["sample_id"],
                name,
                latest["processed_at_utc"],
                int(is_simulated),
            ),
        )
        for reading in readings:
            self._insert_reading(reading)
        return self.list_samples(
            1, 0, sample=(latest["device_id"], latest["sample_id"])
        )[0]

    def save_live_sample(
        self, device_id: str, reading_id: int, name: str
    ) -> SampleSummary | None:
        """Copy the requested snapshot and its preceding window into history."""
        sample_id = str(uuid5(NAMESPACE_URL, f"urn:brew:live-reading:{reading_id}"))
        with self._connection.transaction():
            # Serialize retries with the lookup and protect the window from pruning.
            self._lock_sample_save()
            self._connection.execute("LOCK TABLE live_readings IN SHARE MODE")
            existing = self.list_samples(1, 0, sample=(device_id, sample_id))
            if existing:
                return existing[0]

            rows = self._window_rows(
                "SELECT * FROM live_readings WHERE id <= %s AND (device_id, sample_id) = "
                "(SELECT device_id, sample_id FROM live_readings WHERE id = %s AND device_id = %s) "
                "ORDER BY id DESC LIMIT %s",
                (reading_id, reading_id, device_id, TEMPERATURE_WINDOW_READINGS),
            )
            if not rows:
                return None
            readings: list[ReadingRecord] = [
                {**_reading_record(row), "sample_id": sample_id} for row in rows
            ]
            return self._insert_named_sample(readings, name, is_simulated=False)

    def _lock_sample_save(self) -> None:
        self._connection.execute(
            "LOCK TABLE sample_metadata IN SHARE ROW EXCLUSIVE MODE"
        )

    def live_window(self) -> LiveWindow:
        """Read the most recently reporting device and its latest capture window."""
        rows = self._window_rows(
            "SELECT * FROM live_readings WHERE (device_id, sample_id) = "
            "(SELECT device_id, sample_id FROM live_readings ORDER BY id DESC LIMIT 1) "
            "ORDER BY id DESC LIMIT %s",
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
            "WHERE device_id = %s AND sample_id = %s AND id <= %s ORDER BY id DESC LIMIT %s",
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
        return _continuous_window(
            self._connection.execute(query, parameters).fetchall()
        )

    def check_available(self) -> None:
        """Verify the readings table is accessible without scanning history."""
        self._connection.execute("SELECT id FROM readings LIMIT 1").fetchone()

    def delete_sample(self, device_id: str, sample_id: str) -> None:
        """Remove the saved sample and its data, including on repeated requests."""
        identity = (device_id, sample_id)
        with self._connection.transaction():
            self._lock_sample_save()
            # Delete readings first so concurrent rating and notes writes finish or see no brew.
            self._connection.execute(
                "DELETE FROM readings WHERE device_id = %s AND sample_id = %s", identity
            )
            self._connection.execute(
                "DELETE FROM sample_ratings WHERE device_id = %s AND sample_id = %s",
                identity,
            )
            self._connection.execute(
                "DELETE FROM sample_notes WHERE device_id = %s AND sample_id = %s",
                identity,
            )
            self._connection.execute(
                "DELETE FROM sample_metadata WHERE device_id = %s AND sample_id = %s",
                identity,
            )

    def set_rating(self, device_id: str, sample_id: str, rating: int) -> bool:
        """Set a score only for a brew with saved readings."""
        with self._connection.transaction():
            result = self._connection.execute(
                """
                INSERT INTO sample_ratings (device_id, sample_id, rating)
                SELECT %s, %s, %s
                WHERE EXISTS (
                    SELECT 1 FROM readings WHERE device_id = %s AND sample_id = %s
                    FOR KEY SHARE
                )
                ON CONFLICT (device_id, sample_id)
                DO UPDATE SET rating = excluded.rating
                """,
                (device_id, sample_id, rating, device_id, sample_id),
            )
            return result.rowcount == 1

    def set_notes(self, device_id: str, sample_id: str, notes: str) -> bool:
        """Save notes only for a brew with saved readings."""
        result = self._connection.execute(
            """
            INSERT INTO sample_notes (device_id, sample_id, notes)
            SELECT %s, %s, %s
            WHERE EXISTS (
                SELECT 1 FROM readings WHERE device_id = %s AND sample_id = %s
                FOR KEY SHARE
            )
            ON CONFLICT (device_id, sample_id)
            DO UPDATE SET notes = excluded.notes
            """,
            (device_id, sample_id, notes, device_id, sample_id),
        )
        return result.rowcount == 1

    def list_samples(
        self, limit: int, offset: int, *, sample: tuple[str, str] | None = None
    ) -> list[SampleSummary]:
        """List samples by most recent insertion, with bounded pagination."""
        sample_filter = "WHERE device_id = %s AND sample_id = %s" if sample else ""
        rows = self._connection.execute(
            f"""
            WITH sample_groups AS (
                SELECT COUNT(*) AS reading_count, MAX(id) AS latest_id
                FROM readings {sample_filter}
                GROUP BY device_id, sample_id
                ORDER BY latest_id DESC LIMIT %s OFFSET %s
            )
            SELECT r.device_id, r.sample_id, g.reading_count, g.latest_id,
                r.processed_at_utc, COALESCE(m.display_name, r.sample_id) AS display_name,
                m.recorded_at_utc, COALESCE(m.is_simulated, 0) AS is_simulated, s.rating,
                r.broadband_counts, r.gain, r.integration_ms, {TDS_COLUMNS}
            FROM sample_groups g JOIN readings r ON r.id = g.latest_id
            LEFT JOIN sample_metadata m ON r.device_id = m.device_id AND r.sample_id = m.sample_id
            LEFT JOIN sample_ratings s ON r.device_id = s.device_id AND r.sample_id = s.sample_id
            {TDS_JOINS}
            ORDER BY g.latest_id DESC
            """,
            (*(sample or ()), limit, offset),
        ).fetchall()
        calibration = (
            self._optical_tds_calibration()
            if any(row["device_id"] == REFERENCE_DEVICE_ID for row in rows)
            else None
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
                latest_processed_at_utc=row["processed_at_utc"],
                rating=row["rating"],
                tds=_sample_tds(row, calibration),
            )
            for row in rows
        ]

    def list_rated_brews(self) -> list[RatedBrew]:
        """Return one usable snapshot per real rated brew, oldest first."""
        rows = self._connection.execute(
            """
            SELECT s.device_id, s.sample_id, r.id AS reading_id, s.rating, r.temperature_c,
                r.broadband_counts, r.infrared_counts, r.voltage_mv, r.gain, r.integration_ms
            FROM sample_ratings s
            LEFT JOIN sample_metadata m USING (device_id, sample_id)
            CROSS JOIN LATERAL (
                SELECT id, temperature_c, broadband_counts, infrared_counts, voltage_mv,
                    gain, integration_ms
                FROM readings WHERE device_id = s.device_id AND sample_id = s.sample_id
                ORDER BY id DESC LIMIT 1
            ) r
            WHERE COALESCE(m.is_simulated, 0) = 0
                AND (r.temperature_c IS NOT NULL OR r.broadband_counts IS NOT NULL
                    OR r.infrared_counts IS NOT NULL OR r.voltage_mv IS NOT NULL)
            ORDER BY r.id
            """
        ).fetchall()
        return [RatedBrew(**row) for row in rows]

    def snapshot(
        self, device_id: str, sample_id: str, *, reading_id: int | None = None
    ) -> StoredReading | None:
        """Return a pinned or latest snapshot, including unavailable measurements.

        Insertion order remains defined across device restarts and imported
        captures; sequence and uptime alone cannot establish that order.
        """
        query = (
            "SELECT r.*, m.display_name, m.recorded_at_utc, "
            "COALESCE(m.is_simulated, 0) AS is_simulated, s.rating, COALESCE(n.notes, '') AS notes, "
            f"{TDS_COLUMNS} "
            "FROM readings r LEFT JOIN sample_metadata m "
            "ON r.device_id = m.device_id AND r.sample_id = m.sample_id "
            "LEFT JOIN sample_ratings s ON r.device_id = s.device_id AND r.sample_id = s.sample_id "
            "LEFT JOIN sample_notes n ON r.device_id = n.device_id AND r.sample_id = n.sample_id "
            f"{TDS_JOINS}"
            "WHERE r.device_id = %s AND r.sample_id = %s"
        )
        parameters: tuple[str | int, ...] = (device_id, sample_id)
        if reading_id is not None:
            query += " AND r.id = %s"
            parameters += (reading_id,)
        row = self._connection.execute(
            query + " ORDER BY r.id DESC LIMIT 1", parameters
        ).fetchone()
        if row is None:
            return None
        calibration = (
            self._optical_tds_calibration()
            if device_id == REFERENCE_DEVICE_ID
            else None
        )
        return StoredReading(
            reading_id=row["id"],
            record=_reading_record(row),
            display_name=row["display_name"],
            recorded_at_utc=row["recorded_at_utc"],
            is_simulated=bool(row["is_simulated"]),
            rating=row["rating"],
            notes=row["notes"],
            tds=_sample_tds(row, calibration),
        )


def main(argv: Sequence[str] | None = None) -> int:
    """Save a firmware capture and return a CLI exit status."""
    parser = argparse.ArgumentParser(description=__doc__)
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
        database_url = get_database_url()
    except ValueError as error:
        logger.error("%s", error)
        return EXIT_FAILURE
    try:
        with (
            open_input(args.input) as source,
            connect_database(database_url) as connection,
        ):
            store = ReadingStore(connection)
            store.initialize()
            write_reading = store.insert_live if args.live else store.insert
            rejected = convert_stream(
                source, write_reading, args.device_id, args.sample_id
            )
    except PostgresError as error:
        logger.error(
            "Could not store readings in Postgres (%s); check DATABASE_URL and database permissions",
            type(error).__name__,
        )
        return EXIT_FAILURE
    except (OSError, UnicodeError) as error:
        logger.error("Could not read firmware input: %s", error)
        return EXIT_FAILURE
    return EXIT_FAILURE if rejected else EXIT_SUCCESS


if __name__ == "__main__":
    raise SystemExit(main())

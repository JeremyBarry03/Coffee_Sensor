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


@dataclass(frozen=True)
class StoredReading:
    """A validated record and its database insertion ID."""

    reading_id: int
    record: ReadingRecord


class ReadingStore:
    """Write validated readings using an open SQLite connection."""

    def __init__(self, connection: sqlite3.Connection) -> None:
        self._connection = connection

    def initialize(self) -> None:
        """Create the readings table on first use."""
        self._connection.execute(CREATE_READINGS_TABLE)
        self._connection.execute(
            "CREATE INDEX IF NOT EXISTS readings_sample_id "
            "ON readings (device_id, sample_id, id)"
        )

    def insert(self, reading: ReadingRecord) -> None:
        """Commit one reading so it survives the end of a live capture."""
        with self._connection:
            self._connection.execute(
                INSERT_READING, {**reading, **reading["light"], **reading["tds"]}
            )

    def check_available(self) -> None:
        """Verify the readings table is accessible without scanning history."""
        self._connection.execute("SELECT id FROM readings LIMIT 1").fetchone()

    def list_samples(self, limit: int, offset: int) -> list[SampleSummary]:
        """List samples by most recent insertion, with bounded pagination."""
        rows = self._connection.execute(
            "SELECT device_id, sample_id, COUNT(*), MAX(id) AS latest_id "
            "FROM readings GROUP BY device_id, sample_id "
            "ORDER BY latest_id DESC LIMIT ? OFFSET ?",
            (limit, offset),
        )
        return [SampleSummary(*row) for row in rows]

    def snapshot(
        self, device_id: str, sample_id: str, *, reading_id: int | None = None
    ) -> StoredReading | None:
        """Return a pinned or latest snapshot, including unavailable measurements.

        Insertion order remains defined across device restarts and imported
        captures; sequence and uptime alone cannot establish that order.
        """
        cursor = self._connection.cursor()
        cursor.row_factory = sqlite3.Row
        query = "SELECT * FROM readings WHERE device_id = ? AND sample_id = ?"
        parameters: tuple[str | int, ...] = (device_id, sample_id)
        if reading_id is not None:
            query += " AND id = ?"
            parameters += (reading_id,)
        row = cursor.execute(query + " ORDER BY id DESC LIMIT 1", parameters).fetchone()
        if row is None:
            return None
        converted = convert_reading({field: row[field] for field in REQUIRED_FIELDS})
        record: ReadingRecord = {
            **converted,
            "device_id": row["device_id"],
            "sample_id": row["sample_id"],
            "processed_at_utc": row["processed_at_utc"],
        }
        return StoredReading(reading_id=row["id"], record=record)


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

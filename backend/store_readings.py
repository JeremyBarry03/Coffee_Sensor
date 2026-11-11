"""Store firmware JSON Lines in a local SQLite database."""

import argparse
import logging
import sqlite3
from contextlib import closing
from pathlib import Path
from typing import Sequence

from firmware.convert_readings import (
    EXIT_FAILURE,
    EXIT_SUCCESS,
    ReadingRecord,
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


class ReadingStore:
    """Write validated readings using an open SQLite connection."""

    def __init__(self, connection: sqlite3.Connection) -> None:
        self._connection = connection

    def initialize(self) -> None:
        """Create the readings table on first use."""
        self._connection.execute(CREATE_READINGS_TABLE)

    def insert(self, reading: ReadingRecord) -> None:
        """Commit one reading so it survives the end of a live capture."""
        with self._connection:
            self._connection.execute(
                INSERT_READING, {**reading, **reading["light"], **reading["tds"]}
            )


def main(argv: Sequence[str] | None = None) -> int:
    """Save a firmware capture and return a CLI exit status."""
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--database", required=True, type=Path, help="SQLite database file to create or open"
    )
    args = parse_input_arguments(parser, argv)
    try:
        with (
            open_input(args.input) as source,
            closing(sqlite3.connect(args.database)) as connection,
        ):
            store = ReadingStore(connection)
            store.initialize()
            rejected = convert_stream(source, store.insert, args.device_id, args.sample_id)
    except (OSError, UnicodeError, sqlite3.Error) as error:
        logger.error("Could not store readings in %s: %s", args.database, error)
        return EXIT_FAILURE
    return EXIT_FAILURE if rejected else EXIT_SUCCESS


if __name__ == "__main__":
    raise SystemExit(main())

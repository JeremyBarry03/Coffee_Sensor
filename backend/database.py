"""Postgres configuration shared by the API and the firmware importer."""

import os
from typing import Any

from psycopg import Connection, connect
from psycopg.rows import dict_row

DATABASE_TIMEOUT_SECONDS = 5


def get_database_url() -> str:
    database_url = os.environ.get("DATABASE_URL", "").strip()
    if not database_url.startswith(("postgresql://", "postgres://")):
        raise ValueError("Set DATABASE_URL to a Postgres connection URL")
    return database_url


def connect_database(database_url: str) -> Connection[dict[str, Any]]:
    return connect(
        database_url,
        row_factory=dict_row,
        connect_timeout=DATABASE_TIMEOUT_SECONDS,
        autocommit=True,
    )

"""Live readings, saved brew profiles, and demo recordings for Brew."""

import logging
import os
import sqlite3
from collections.abc import AsyncIterator, Iterator
from contextlib import asynccontextmanager, closing, contextmanager
from pathlib import Path
from typing import Annotated

from fastapi import Depends, FastAPI, HTTPException, Query, Request
from fastapi.responses import JSONResponse, Response
from psycopg import Error as PostgresError
from psycopg import connect
from psycopg.rows import dict_row

from backend.profiles import (
    LiveReadings,
    SampleProfile,
    SampleRating,
    build_live_readings,
    build_sample_profile,
)
from backend.recordings import (
    BluetoothSampleRequest,
    LiveSampleRequest,
    RecordingRequest,
    create_simulated_recording,
)
from backend.store_readings import (
    MAX_READING_ID,
    ReadingStore,
    SampleSummary,
    StoredReading,
)

logger = logging.getLogger(__name__)
DATABASE_ENV = "COFFEE_DATABASE_PATH"
DATABASE_URL_ENV = "DATABASE_URL"
DEFAULT_DATABASE_PATH = (
    Path(__file__).resolve().parents[1] / "data" / "readings.sqlite3"
)
DATABASE_TIMEOUT_SECONDS = 5
DEFAULT_PAGE_SIZE = 50
MAX_PAGE_SIZE = 200
NO_STORE = "no-store"
Identifier = Annotated[str, Query(min_length=1, pattern=r"\S")]


@contextmanager
def open_store(database: Path | str) -> Iterator[ReadingStore]:
    """Give each operation an exclusive, promptly closed connection."""
    if isinstance(database, str):
        with closing(
            connect(
                database,
                row_factory=dict_row,
                connect_timeout=DATABASE_TIMEOUT_SECONDS,
                autocommit=True,
            )
        ) as connection:
            yield ReadingStore(connection)
        return
    with closing(
        sqlite3.connect(
            database,
            timeout=DATABASE_TIMEOUT_SECONDS,
            check_same_thread=False,
        )
    ) as connection:
        yield ReadingStore(connection)


def get_store(request: Request) -> Iterator[ReadingStore]:
    with open_store(request.app.state.database) as store:
        yield store


StoreDependency = Annotated[ReadingStore, Depends(get_store)]


def get_sample_reading(
    device_id: Identifier,
    sample_id: Identifier,
    store: StoreDependency,
    reading_id: Annotated[int | None, Query(ge=1, le=MAX_READING_ID)] = None,
) -> StoredReading:
    """Resolve the shared snapshot for saved metrics and temperatures."""
    stored = store.snapshot(device_id, sample_id, reading_id=reading_id)
    if stored is None:
        raise HTTPException(status_code=404, detail="Coffee sample not found")
    return stored


SampleReadingDependency = Annotated[StoredReading, Depends(get_sample_reading)]


def create_app(database_path: Path | None = None) -> FastAPI:
    """Configure an independent app; database I/O starts with its lifespan."""
    database_url = os.getenv(DATABASE_URL_ENV) if database_path is None else None
    if database_url is not None and not database_url.startswith(
        ("postgresql://", "postgres://")
    ):
        raise ValueError(f"{DATABASE_URL_ENV} must be a PostgreSQL URL")

    configured_path = database_path
    if configured_path is None and database_url is None:
        environment_path = os.getenv(DATABASE_ENV)
        if environment_path is not None and not environment_path.strip():
            raise ValueError(f"{DATABASE_ENV} must not be blank")
        configured_path = (
            Path(environment_path) if environment_path else DEFAULT_DATABASE_PATH
        )
    database = (
        configured_path.expanduser().resolve()
        if configured_path is not None
        else database_url
    )
    assert database is not None

    @asynccontextmanager
    async def lifespan(application: FastAPI) -> AsyncIterator[None]:
        if isinstance(database, Path):
            database.parent.mkdir(parents=True, exist_ok=True)
        with open_store(database) as store:
            store.initialize()
        logger.info(
            "Coffee API %s database initialized",
            "Postgres" if isinstance(database, str) else "SQLite",
        )
        yield

    application = FastAPI(title="Coffee Sensor API", version="0.1.0", lifespan=lifespan)
    application.state.database = database

    async def database_error(request: Request, error: Exception) -> JSONResponse:
        logger.error("Sample database operation failed (%s)", type(error).__name__)
        return JSONResponse(
            status_code=503, content={"detail": "Sample storage unavailable"}
        )

    application.add_exception_handler(sqlite3.Error, database_error)
    application.add_exception_handler(PostgresError, database_error)

    @application.get("/api/health")
    def health(store: StoreDependency) -> dict[str, str]:
        store.check_available()
        return {"status": "ok"}

    @application.get("/api/samples", response_model=list[SampleSummary])
    def list_samples(
        store: StoreDependency,
        limit: Annotated[int, Query(ge=1, le=MAX_PAGE_SIZE)] = DEFAULT_PAGE_SIZE,
        offset: Annotated[int, Query(ge=0)] = 0,
    ) -> list[SampleSummary]:
        return store.list_samples(limit, offset)

    @application.get("/api/samples/profile", response_model=SampleProfile)
    def sample_profile(
        stored: SampleReadingDependency, store: StoreDependency, response: Response
    ) -> SampleProfile:
        response.headers["Cache-Control"] = NO_STORE
        return build_sample_profile(
            stored, temperatures=store.sample_temperatures(stored)
        )

    @application.put("/api/samples/rating", response_model=SampleRating)
    def rate_sample(
        device_id: Identifier,
        sample_id: Identifier,
        score: SampleRating,
        store: StoreDependency,
    ) -> SampleRating:
        if not store.set_rating(device_id, sample_id, score.rating):
            raise HTTPException(status_code=404, detail="Coffee sample not found")
        return score

    @application.get("/api/live", response_model=LiveReadings)
    def live_readings(store: StoreDependency, response: Response) -> LiveReadings:
        response.headers["Cache-Control"] = NO_STORE
        return build_live_readings(store.live_window())

    @application.post(
        "/api/live/samples", response_model=SampleSummary, status_code=201
    )
    def save_live_sample(
        request: LiveSampleRequest, store: StoreDependency
    ) -> SampleSummary:
        saved = store.save_live_sample(
            request.device_id, request.reading_id, request.name
        )
        if saved is None:
            raise HTTPException(
                status_code=404, detail="This sensor reading has expired."
            )
        if saved.display_name != request.name:
            raise HTTPException(
                status_code=409, detail="This sensor reading is already saved."
            )
        return saved

    @application.post(
        "/api/bluetooth/samples", response_model=SampleSummary, status_code=201
    )
    def save_bluetooth_sample(
        request: BluetoothSampleRequest, store: StoreDependency
    ) -> SampleSummary:
        try:
            reading = request.to_record()
        except (ValueError, OverflowError) as error:
            raise HTTPException(status_code=422, detail=str(error)) from error
        saved = store.save_bluetooth_sample(reading, request.name)
        if saved.display_name != request.name:
            raise HTTPException(
                status_code=409, detail="This sensor reading is already saved."
            )
        return saved

    @application.post("/api/recordings", response_model=SampleSummary, status_code=201)
    def record_sample(
        request: RecordingRequest, store: StoreDependency
    ) -> SampleSummary:
        return create_simulated_recording(store, request)

    return application


app = create_app()

"""Live readings, saved brew profiles, and demo recordings for Brew."""

import logging
from collections.abc import AsyncIterator, Iterator
from contextlib import asynccontextmanager
from typing import Annotated

from fastapi import Depends, FastAPI, HTTPException, Query, Request, status
from fastapi.responses import JSONResponse, Response
from psycopg import Error as PostgresError

from backend.database import connect_database, get_database_url
from backend.perfect_cup import (
    DemoCup,
    PerfectCup,
    generate_demo_cup,
    select_perfect_cup,
)
from backend.profiles import (
    LiveReadings,
    SampleNotes,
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
DEFAULT_PAGE_SIZE = 50
MAX_PAGE_SIZE = 200
NO_STORE = "no-store"
Identifier = Annotated[str, Query(min_length=1, pattern=r"\S")]


def get_store(request: Request) -> Iterator[ReadingStore]:
    with connect_database(request.app.state.database_url) as connection:
        yield ReadingStore(connection)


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


def _confirm_saved_sample_name(
    saved: SampleSummary, requested_name: str
) -> SampleSummary:
    if saved.display_name != requested_name:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This sensor reading is already saved.",
        )
    return saved


def create_app() -> FastAPI:
    """Configure an independent app that connects to Postgres at startup."""

    @asynccontextmanager
    async def lifespan(application: FastAPI) -> AsyncIterator[None]:
        database_url = get_database_url()
        try:
            with connect_database(database_url) as connection:
                ReadingStore(connection).initialize()
        except PostgresError as error:
            raise RuntimeError(
                f"Could not initialize Postgres ({type(error).__name__}); check DATABASE_URL and database permissions"
            ) from None
        application.state.database_url = database_url
        logger.info("Coffee API Postgres database initialized")
        yield

    application = FastAPI(title="Coffee Sensor API", version="0.1.0", lifespan=lifespan)

    async def database_error(request: Request, error: Exception) -> JSONResponse:
        logger.error("Sample database operation failed (%s)", type(error).__name__)
        return JSONResponse(
            status_code=503, content={"detail": "Sample storage unavailable"}
        )

    application.add_exception_handler(PostgresError, database_error)

    @application.get("/api/health")
    def health(store: StoreDependency) -> dict[str, str]:
        store.check_available()
        return {"status": "ok"}

    @application.get("/api/samples", response_model=list[SampleSummary])
    def list_samples(
        store: StoreDependency,
        response: Response,
        limit: Annotated[int, Query(ge=1, le=MAX_PAGE_SIZE)] = DEFAULT_PAGE_SIZE,
        offset: Annotated[int, Query(ge=0)] = 0,
    ) -> list[SampleSummary]:
        response.headers["Cache-Control"] = NO_STORE
        return store.list_samples(limit, offset)

    @application.delete("/api/samples")
    def delete_sample(
        device_id: Identifier, sample_id: Identifier, store: StoreDependency
    ) -> dict[str, bool]:
        store.delete_sample(device_id, sample_id)
        return {"deleted": True}

    @application.get("/api/perfect-cup", response_model=PerfectCup)
    def perfect_cup(store: StoreDependency, response: Response) -> PerfectCup:
        response.headers["Cache-Control"] = NO_STORE
        return select_perfect_cup(store.list_rated_brews())

    @application.get("/api/perfect-cup/demo", response_model=DemoCup)
    def perfect_cup_demo() -> DemoCup:
        return generate_demo_cup()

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

    @application.put("/api/samples/notes", response_model=SampleNotes)
    def save_sample_notes(
        device_id: Identifier,
        sample_id: Identifier,
        notes: SampleNotes,
        store: StoreDependency,
    ) -> SampleNotes:
        if not store.set_notes(device_id, sample_id, notes.notes):
            raise HTTPException(status_code=404, detail="Coffee sample not found")
        return notes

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
        return _confirm_saved_sample_name(saved, request.name)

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
        return _confirm_saved_sample_name(saved, request.name)

    @application.post("/api/recordings", response_model=SampleSummary, status_code=201)
    def record_sample(
        request: RecordingRequest, store: StoreDependency
    ) -> SampleSummary:
        return create_simulated_recording(store, request)

    return application


app = create_app()

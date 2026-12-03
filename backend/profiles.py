"""Public sample contracts and mapping from validated stored readings."""

from collections.abc import Sequence
from datetime import UTC, datetime

from pydantic import BaseModel, ConfigDict, Field, field_validator

from backend.store_readings import (
    MAX_SAMPLE_NOTES_LENGTH,
    LiveWindow,
    StoredReading,
    TemperaturePoint,
)
from backend.tds import Tds

LIVE_FRESHNESS_SECONDS = 10
MILLISECONDS_PER_SECOND = 1000


class OpticalProfile(BaseModel):
    """Uncalibrated optical counts and the settings used to acquire them."""

    model_config = ConfigDict(frozen=True)

    broadband_counts: int | None
    infrared_counts: int | None
    gain: int
    integration_ms: int


class SampleProfile(BaseModel):
    """Measurements from one specific reading."""

    model_config = ConfigDict(frozen=True)

    device_id: str
    sample_id: str
    display_name: str
    reading_id: int
    sequence: int
    uptime_ms: int
    processed_at_utc: datetime
    recorded_at_utc: datetime | None
    is_simulated: bool
    rating: int | None
    notes: str
    temperature_c: float | None
    electrical_signal_mv: float | None
    optical: OpticalProfile
    temperatures: list[TemperaturePoint]
    tds: Tds | None = None


class LiveReadings(BaseModel):
    model_config = ConfigDict(frozen=True)

    latest: SampleProfile | None
    fresh_for_ms: int


class SampleRating(BaseModel):
    """The integer taste score a user assigns to a saved brew."""

    rating: int = Field(strict=True, ge=1, le=10)


class SampleNotes(BaseModel):
    """The user's multiline notes for a saved brew."""

    notes: str = Field(strict=True, max_length=MAX_SAMPLE_NOTES_LENGTH)

    @field_validator("notes")
    @classmethod
    def reject_null_bytes(cls, notes: str) -> str:
        if "\x00" in notes:
            raise ValueError("Notes cannot contain null characters")
        return notes


def build_live_readings(window: LiveWindow) -> LiveReadings:
    if window.latest is None:
        return LiveReadings(latest=None, fresh_for_ms=0)
    latest = build_sample_profile(window.latest, temperatures=window.temperatures)
    age_seconds = max(
        0.0, (datetime.now(UTC) - latest.processed_at_utc).total_seconds()
    )
    return LiveReadings(
        latest=latest,
        fresh_for_ms=max(
            0, int((LIVE_FRESHNESS_SECONDS - age_seconds) * MILLISECONDS_PER_SECOND)
        ),
    )


def build_sample_profile(
    stored: StoredReading, *, temperatures: Sequence[TemperaturePoint]
) -> SampleProfile:
    """Use stored metadata when present and sample ID for older captures."""
    reading = stored.record
    return SampleProfile(
        device_id=reading["device_id"],
        sample_id=reading["sample_id"],
        display_name=stored.display_name or reading["sample_id"],
        reading_id=stored.reading_id,
        sequence=reading["sequence"],
        uptime_ms=reading["uptime_ms"],
        processed_at_utc=datetime.fromisoformat(reading["processed_at_utc"]),
        recorded_at_utc=(
            datetime.fromisoformat(stored.recorded_at_utc)
            if stored.recorded_at_utc is not None
            else None
        ),
        is_simulated=stored.is_simulated,
        rating=stored.rating,
        notes=stored.notes,
        temperature_c=reading["temperature_c"],
        electrical_signal_mv=reading["tds"]["voltage_mv"],
        optical=OpticalProfile(**reading["light"]),
        temperatures=list(temperatures),
        tds=stored.tds,
    )

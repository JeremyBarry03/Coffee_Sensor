"""Public sample contracts and mapping from validated stored readings."""

from datetime import datetime

from pydantic import BaseModel, ConfigDict

from backend.store_readings import StoredReading


class OpticalProfile(BaseModel):
    """Uncalibrated optical counts and the settings used to acquire them."""

    model_config = ConfigDict(frozen=True)

    broadband_counts: int | None
    infrared_counts: int | None
    gain: int
    integration_ms: int


class SampleProfile(BaseModel):
    """Cards and optical bars from the same latest-inserted reading."""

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
    temperature_c: float | None
    electrical_signal_mv: float | None
    optical: OpticalProfile


def build_sample_profile(stored: StoredReading) -> SampleProfile:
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
        temperature_c=reading["temperature_c"],
        electrical_signal_mv=reading["tds"]["voltage_mv"],
        optical=OpticalProfile(**reading["light"]),
    )

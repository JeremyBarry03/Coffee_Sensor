"""Named recording requests and synthetic samples for previewing the app."""

from datetime import UTC, datetime
from random import Random, SystemRandom
from typing import Annotated
from uuid import uuid4

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from backend.store_readings import MAX_READING_ID, ReadingStore, SampleSummary
from firmware.convert_readings import ReadingRecord, convert_reading

MAX_SAMPLE_NAME_LENGTH = 80
SIMULATED_DEVICE_ID = "simulator"
SIMULATED_TEMPERATURE_RANGE_C = (20.0, 55.0)
SIMULATED_VOLTAGE_RANGE_MV = (200.0, 2000.0)
SIMULATED_BROADBAND_RANGE = (1000, 20000)
SIMULATED_GAIN = 25
SIMULATED_INTEGRATION_MS = 100


class RecordingRequest(BaseModel):
    """A user-provided name; IDs and timestamps are assigned by the server."""

    model_config = ConfigDict(extra="forbid")

    name: Annotated[
        str,
        StringConstraints(
            strip_whitespace=True, min_length=1, max_length=MAX_SAMPLE_NAME_LENGTH
        ),
    ]


class LiveSampleRequest(RecordingRequest):
    """Name the live reading that was on screen when the user tapped Save."""

    device_id: Annotated[str, StringConstraints(pattern=r"\S")]
    reading_id: Annotated[int, Field(ge=1, le=MAX_READING_ID)]


def create_simulated_recording(
    store: ReadingStore, request: RecordingRequest, *, generator: Random | None = None
) -> SampleSummary:
    """Generate one snapshot in the existing schema, without claiming calibration.

    ADC is unavailable because this simulation has no physical ADC conversion.
    The random generator can be seeded by callers for reproducible tests.
    """
    random = generator if generator is not None else SystemRandom()
    broadband = random.randint(*SIMULATED_BROADBAND_RANGE)
    converted = convert_reading(
        {
            "sequence": 0,
            "uptime_ms": 0,
            "temperature_c": round(random.uniform(*SIMULATED_TEMPERATURE_RANGE_C), 1),
            "broadband_counts": broadband,
            "infrared_counts": random.randint(0, broadband),
            "gain": SIMULATED_GAIN,
            "integration_ms": SIMULATED_INTEGRATION_MS,
            "raw_adc": None,
            "voltage_mv": round(random.uniform(*SIMULATED_VOLTAGE_RANGE_MV), 1),
        }
    )
    reading: ReadingRecord = {
        **converted,
        "device_id": SIMULATED_DEVICE_ID,
        "sample_id": str(uuid4()),
        "processed_at_utc": datetime.now(UTC).isoformat(),
    }
    return store.insert_simulated(reading, request.name)

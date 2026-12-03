"""TDS estimates"""

from dataclasses import dataclass
from typing import Literal


REFERENCE_DEVICE_ID = "ble:F34176BB-9E6E-8A89-752C-BF00B96C7BEC"
REFERENCE_SAMPLE_ID = "8c443762-a4f4-57ae-ab55-6ba8814cd6b3"
REFERENCE_TDS_FRACTION = 0.0125
REFERENCE_DILUTIONS = (
    (REFERENCE_SAMPLE_ID, 1.0),
    ("ac6d719d-a8cd-5641-b2d1-ba8b334e74ad", 0.5),
    ("74a8201a-adbe-5fb6-8ecf-6f34090b5aab", 0.0),
)

DEMO_WATER_COUNTS = 20_000
DEMO_MIN_TDS_FRACTION = 0.01
DEMO_TDS_FRACTION_SPAN = 0.006


@dataclass(frozen=True)
class Tds:
    """A mass fraction with the method used to estimate it."""

    fraction: float
    source: Literal["dilution", "simulated"]


def estimate_tds(
    *,
    is_simulated: bool,
    broadband_counts: int | None,
    reference_tds_fraction: float | None = None,
    coffee_fraction: float | None = None,
) -> Tds | None:
    """Use the known dilution for real brews and fictional values for demos."""
    if is_simulated:
        if broadband_counts is None:
            return None
        light_fraction = broadband_counts / DEMO_WATER_COUNTS
        fraction = DEMO_MIN_TDS_FRACTION + (1 - light_fraction) * DEMO_TDS_FRACTION_SPAN
        return Tds(fraction, "simulated")

    if reference_tds_fraction is None or coffee_fraction is None:
        return None
    return Tds(reference_tds_fraction * coffee_fraction, "dilution")

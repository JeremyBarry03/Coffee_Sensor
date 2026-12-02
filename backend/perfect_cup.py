"""Select a saved reference from the rated brew history."""

from collections.abc import Sequence
from dataclasses import dataclass
from math import isfinite
from statistics import mean
from typing import Literal

from pydantic import BaseModel

from backend.store_readings import RatedBrew

REQUIRED_RATINGS = 5
FAVORITE_RATING = 8
MIN_MODEL_BREWS = 20
VALIDATION_BREWS = 6
MIN_TRAINING_PER_CLASS = 4
MIN_VALIDATION_PER_CLASS = 2
MIN_BALANCED_ACCURACY = 0.75


class PerfectCupSource(BaseModel):
    device_id: str
    sample_id: str
    reading_id: int


class PerfectCup(BaseModel):
    rated_count: int
    required_ratings: int = REQUIRED_RATINGS
    method: Literal["highest_rated", "learned_temperature"] | None = None
    source: PerfectCupSource | None = None


@dataclass(frozen=True)
class TemperatureModel:
    favorite_c: float
    other_c: float

    def predicts_favorite(self, temperature_c: float) -> bool:
        return abs(temperature_c - self.favorite_c) < abs(temperature_c - self.other_c)


def _fit_temperature_model(
    examples: Sequence[tuple[float, int]],
) -> TemperatureModel | None:
    """Fit on older brews and check both rating groups on newer brews."""
    if len(examples) < MIN_MODEL_BREWS:
        return None

    training = examples[:-VALIDATION_BREWS]
    validation = examples[-VALIDATION_BREWS:]
    favorites = [
        temperature for temperature, rating in training if rating >= FAVORITE_RATING
    ]
    others = [
        temperature for temperature, rating in training if rating < FAVORITE_RATING
    ]
    if min(len(favorites), len(others)) < MIN_TRAINING_PER_CLASS:
        return None

    model = TemperatureModel(favorite_c=mean(favorites), other_c=mean(others))
    favorite_hits = [
        model.predicts_favorite(temperature)
        for temperature, rating in validation
        if rating >= FAVORITE_RATING
    ]
    other_hits = [
        not model.predicts_favorite(temperature)
        for temperature, rating in validation
        if rating < FAVORITE_RATING
    ]
    if min(len(favorite_hits), len(other_hits)) < MIN_VALIDATION_PER_CLASS:
        return None
    balanced_accuracy = mean((mean(favorite_hits), mean(other_hits)))
    return model if balanced_accuracy >= MIN_BALANCED_ACCURACY else None


def select_perfect_cup(brews: Sequence[RatedBrew]) -> PerfectCup:
    """Return progress and, once unlocked, the reading to use as a reference."""
    rated_count = len(brews)
    if rated_count < REQUIRED_RATINGS:
        return PerfectCup(rated_count=rated_count)

    source = max(brews, key=lambda brew: (brew.rating, brew.reading_id))
    method: Literal["highest_rated", "learned_temperature"] = "highest_rated"
    measured = [
        (brew, brew.temperature_c)
        for brew in sorted(brews, key=lambda brew: brew.reading_id)
        if brew.temperature_c is not None and isfinite(brew.temperature_c)
    ]
    model = _fit_temperature_model(
        [(temperature, brew.rating) for brew, temperature in measured]
    )
    if model is not None:
        # Pick a measured brew close to the learned favorite temperature.
        source, _ = min(
            (
                (brew, temperature)
                for brew, temperature in measured
                if brew.rating >= FAVORITE_RATING
            ),
            key=lambda item: (
                abs(item[1] - model.favorite_c),
                -item[0].rating,
                -item[0].reading_id,
            ),
        )
        method = "learned_temperature"

    return PerfectCup(
        rated_count=rated_count,
        method=method,
        source=PerfectCupSource(
            device_id=source.device_id,
            sample_id=source.sample_id,
            reading_id=source.reading_id,
        ),
    )

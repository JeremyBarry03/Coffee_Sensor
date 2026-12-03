"""Select a saved reference from the rated brew history."""

from collections import Counter
from collections.abc import Sequence
from math import isfinite, nan
from typing import Literal

from pydantic import BaseModel
from sklearn.impute import SimpleImputer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import balanced_accuracy_score
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

from backend.store_readings import RatedBrew

REQUIRED_RATINGS = 5
FAVORITE_RATING = 8
MIN_MODEL_BREWS = 20
VALIDATION_BREWS = 6
MIN_TRAINING_PER_CLASS = 4
MIN_VALIDATION_PER_CLASS = 2
MIN_BALANCED_ACCURACY = 0.75
MODEL_MAX_ITERATIONS = 500

SelectionMethod = Literal["highest_rated", "learned_preference"]
OpticalSettings = tuple[int | None, int | None]


class PerfectCupSource(BaseModel):
    device_id: str
    sample_id: str
    reading_id: int


class PerfectCup(BaseModel):
    rated_count: int
    required_ratings: int = REQUIRED_RATINGS
    method: SelectionMethod | None = None
    source: PerfectCupSource | None = None


def _sensor_examples(
    brews: Sequence[RatedBrew], optical_settings: OpticalSettings | None
) -> list[tuple[RatedBrew, list[float]]]:
    """Build rows ordered as temperature, broadband, infrared, and voltage."""
    examples = []
    for brew in brews:
        # Raw counts are comparable only at the same gain and integration time.
        optical_matches = (brew.gain, brew.integration_ms) == optical_settings
        values = (
            brew.temperature_c,
            brew.broadband_counts if optical_matches else None,
            brew.infrared_counts if optical_matches else None,
            brew.voltage_mv,
        )
        features = [
            value if value is not None and isfinite(value) else nan for value in values
        ]
        if any(isfinite(value) for value in features):
            examples.append((brew, features))
    return examples


def _select_with_model(brews: Sequence[RatedBrew]) -> RatedBrew | None:
    """Train on older brews, validate on newer ones, and rank saved favorites."""
    if len(brews) < MIN_MODEL_BREWS:
        return None

    ordered = sorted(brews, key=lambda brew: brew.reading_id)
    older = ordered[:-VALIDATION_BREWS]
    settings_counts = Counter(
        (brew.gain, brew.integration_ms)
        for brew in older
        if brew.gain is not None
        and brew.integration_ms is not None
        and (brew.broadband_counts is not None or brew.infrared_counts is not None)
    )
    common_settings = settings_counts.most_common(1)
    optical_settings = common_settings[0][0] if common_settings else None
    training = _sensor_examples(older, optical_settings)
    validation = _sensor_examples(ordered[-VALIDATION_BREWS:], optical_settings)
    training_labels = [brew.rating >= FAVORITE_RATING for brew, _ in training]
    validation_labels = [brew.rating >= FAVORITE_RATING for brew, _ in validation]
    if (
        len(training) + len(validation) < MIN_MODEL_BREWS
        or min(training_labels.count(True), training_labels.count(False))
        < MIN_TRAINING_PER_CLASS
        or min(validation_labels.count(True), validation_labels.count(False))
        < MIN_VALIDATION_PER_CLASS
    ):
        return None

    # Fit preprocessing on the training brews so held-out readings stay independent.
    model = make_pipeline(
        SimpleImputer(strategy="median", keep_empty_features=True),
        StandardScaler(),
        LogisticRegression(class_weight="balanced", max_iter=MODEL_MAX_ITERATIONS),
    )
    model.fit([features for _, features in training], training_labels)
    predictions = model.predict([features for _, features in validation])
    if balanced_accuracy_score(validation_labels, predictions) < MIN_BALANCED_ACCURACY:
        return None

    favorites = [
        (brew, features)
        for brew, features in training + validation
        if brew.rating >= FAVORITE_RATING
    ]
    scores = model.decision_function([features for _, features in favorites])
    source, _ = max(
        zip((brew for brew, _ in favorites), scores, strict=True),
        key=lambda item: (item[1], item[0].rating, item[0].reading_id),
    )
    return source


def select_perfect_cup(brews: Sequence[RatedBrew]) -> PerfectCup:
    """Return progress and, once unlocked, the reading to use as a reference."""
    rated_count = len(brews)
    if rated_count < REQUIRED_RATINGS:
        return PerfectCup(rated_count=rated_count)

    learned_source = _select_with_model(brews)
    source = learned_source or max(
        brews, key=lambda brew: (brew.rating, brew.reading_id)
    )

    return PerfectCup(
        rated_count=rated_count,
        method="learned_preference" if learned_source is not None else "highest_rated",
        source=PerfectCupSource(
            device_id=source.device_id,
            sample_id=source.sample_id,
            reading_id=source.reading_id,
        ),
    )

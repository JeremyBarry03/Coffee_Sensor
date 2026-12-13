"""Select a saved reference from the rated brew history."""

from collections import Counter
from collections.abc import Sequence
from math import isfinite, nan
from random import Random
from typing import Literal

from pydantic import BaseModel
from sklearn.impute import SimpleImputer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import balanced_accuracy_score
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

from backend.store_readings import RatedBrew
from backend.tds import Tds, estimate_tds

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
    explanation: list[str] = []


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


def _select_with_model(
    brews: Sequence[RatedBrew],
) -> tuple[RatedBrew | None, list[str]]:
    """Train on older brews, validate on newer ones, and rank saved favorites."""
    if len(brews) < MIN_MODEL_BREWS:
        return None, [
            f"Logistic regression needs {MIN_MODEL_BREWS} rated brews. This set has {len(brews)}."
        ]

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
        return None, [
            "The model needs 20 usable examples, with at least four favorites and four other brews in training and two of each in validation. This set falls short."
        ]

    # Fit preprocessing on the training brews so held-out readings stay independent.
    model = make_pipeline(
        SimpleImputer(strategy="median", keep_empty_features=True),
        StandardScaler(),
        LogisticRegression(class_weight="balanced", max_iter=MODEL_MAX_ITERATIONS),
    )
    model.fit([features for _, features in training], training_labels)
    predictions = model.predict([features for _, features in validation])
    accuracy = balanced_accuracy_score(validation_labels, predictions)
    recalls = []
    for label in (True, False):
        correct = sum(
            actual == label and predicted == label
            for actual, predicted in zip(validation_labels, predictions, strict=True)
        )
        recalls.append(f"{correct}/{validation_labels.count(label)}")
    notes = [
        f"Trained on {len(training)} older brews. A rating of 8/10 or higher labels a favorite.",
        f"Tested on {len(validation)} newer brews. Balanced accuracy averages the fraction correct in each group (favorites first): ({recalls[0]} + {recalls[1]}) / 2 = {accuracy:.1%}. Required: 75%.",
    ]
    if accuracy < MIN_BALANCED_ACCURACY:
        return None, notes

    favorites = [
        (brew, features)
        for brew, features in training + validation
        if brew.rating >= FAVORITE_RATING
    ]
    scores = model.decision_function([features for _, features in favorites])
    winner = max(
        range(len(favorites)),
        key=lambda i: (scores[i], favorites[i][0].rating, favorites[i][0].reading_id),
    )
    source, inputs = favorites[winner]
    classifier = model.steps[-1][1]
    scaled = model[:-1].transform([inputs])[0]
    notes.append(
        "For each input, subtract its training mean and divide by its training scale. Missing or incompatible readings use the training median (zero for an entirely missing input)."
    )
    contributions = []
    for name, weight, value in zip(
        ("Temperature", "Broadband", "Infrared", "Voltage"),
        classifier.coef_[0],
        scaled,
        strict=True,
    ):
        contributions.append(weight * value)
        notes.append(
            f"{name}: weight {weight:.3f} × standardized reading {value:.3f} = {weight * value:+.3f}"
        )
    notes.append(
        f"Score ≈ {classifier.intercept_[0]:.3f} (intercept) "
        + " ".join(f"{term:+.3f}" for term in contributions)
        + f" = {scores[winner]:.3f}."
    )
    probability = model.predict_proba([inputs])[0, 1]
    notes.append(
        f"Estimated favorite probability = 1 / (1 + exp(−score)) = {probability:.1%}. This brew scored highest among {len(favorites)} rated favorites."
    )
    return source, notes


def select_perfect_cup(brews: Sequence[RatedBrew]) -> PerfectCup:
    """Return progress and, once unlocked, the reading to use as a reference."""
    rated_count = len(brews)
    if rated_count < REQUIRED_RATINGS:
        return PerfectCup(rated_count=rated_count)

    learned_source, explanation = _select_with_model(brews)
    source = learned_source or max(
        brews, key=lambda brew: (brew.rating, brew.reading_id)
    )

    return PerfectCup(
        rated_count=rated_count,
        explanation=explanation
        if learned_source
        else [
            *explanation,
            f"Maximum rating across {rated_count} brews = {source.rating}/10. The newest reading wins a tie.",
        ],
        method="learned_preference" if learned_source is not None else "highest_rated",
        source=PerfectCupSource(
            device_id=source.device_id,
            sample_id=source.sample_id,
            reading_id=source.reading_id,
        ),
    )


class DemoCup(BaseModel):
    selection: PerfectCup
    brews: list[RatedBrew]
    selected_tds: Tds | None


def generate_demo_cup() -> DemoCup:
    rng = Random(405)
    brews = []
    for number in range(1, 21):
        warm = number % 2 == 0
        temperature = round(rng.uniform(64, 70) if warm else rng.uniform(40, 48), 1)
        rating = rng.randint(8, 10) if warm else rng.randint(4, 7)
        brews.append(
            RatedBrew(
                device_id="classroom-demo",
                sample_id=f"Demo brew {number}",
                reading_id=number,
                rating=rating,
                temperature_c=temperature,
                broadband_counts=rng.randint(500, 2000),
                infrared_counts=rng.randint(100, 450),
                voltage_mv=rng.randint(300, 600),
                gain=25,
                integration_ms=100,
            )
        )
    selection = select_perfect_cup(brews)
    winner = next(
        b
        for b in brews
        if selection.source and b.reading_id == selection.source.reading_id
    )
    return DemoCup(
        selection=selection,
        brews=brews,
        selected_tds=estimate_tds(
            is_simulated=True,
            broadband_counts=winner.broadband_counts,
        ),
    )

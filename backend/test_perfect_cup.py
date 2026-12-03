"""Behavior tests for preference learning and reference selection."""

from collections.abc import Sequence
from dataclasses import replace
from unittest import TestCase

from backend.perfect_cup import select_perfect_cup
from backend.store_readings import RatedBrew


def rated_brews(examples: Sequence[tuple[float | None, int]]) -> list[RatedBrew]:
    return [
        RatedBrew("sensor-1", f"brew-{number}", number, rating, temperature)
        for number, (temperature, rating) in enumerate(examples, start=1)
    ]


class PerfectCupTests(TestCase):
    def test_optical_readings_can_change_the_reference_at_identical_temperatures(
        self,
    ) -> None:
        brews = rated_brews([(60.0, 10)] + [(60.0, 5), (60.0, 9)] * 10)
        brews = [
            replace(
                brew,
                broadband_counts=1000 if brew.rating == 9 else 100,
                gain=25,
                integration_ms=100,
            )
            for brew in brews
        ]
        brews[0] = replace(brews[0], broadband_counts=60_000, gain=428)
        cup = select_perfect_cup(brews)
        self.assertEqual(cup.method, "learned_preference")
        assert cup.source is not None
        self.assertEqual(cup.source.reading_id, 21)

    def test_voltage_can_drive_the_result_without_optical_or_temperature_readings(
        self,
    ) -> None:
        brews = rated_brews([(None, 10), (None, 5)] + [(None, 9), (None, 5)] * 9)
        brews = [
            replace(brew, voltage_mv=500 if brew.rating == 9 else 300) for brew in brews
        ]
        cup = select_perfect_cup(brews)
        self.assertEqual(cup.method, "learned_preference")
        assert cup.source is not None
        self.assertEqual(cup.source.reading_id, 19)

    def test_uses_highest_rating_when_newer_brews_disagree_with_the_model(self) -> None:
        older = [(67.0, 10), (50.0, 5)] + [(61.0, 9), (50.0, 5)] * 6
        newer = [(61.0, 5), (50.0, 9)] * 3
        cup = select_perfect_cup(rated_brews(older + newer))
        self.assertEqual(cup.method, "highest_rated")
        assert cup.source is not None
        self.assertEqual(cup.source.reading_id, 1)

    def test_ratings_from_one_class_unlock_reference_but_cannot_train(
        self,
    ) -> None:
        cup = select_perfect_cup(rated_brews([(60.0, 9)] * 20))
        self.assertEqual(cup.rated_count, 20)
        self.assertEqual(cup.method, "highest_rated")
        assert cup.source is not None
        self.assertEqual(cup.source.reading_id, 20)

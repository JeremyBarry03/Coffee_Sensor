"""Behavior tests for the temperature model and reference selection."""

from collections.abc import Sequence
from unittest import TestCase

from backend.perfect_cup import select_perfect_cup
from backend.store_readings import RatedBrew


def rated_brews(examples: Sequence[tuple[float | None, int]]) -> list[RatedBrew]:
    return [
        RatedBrew("sensor-1", f"brew-{number}", number, rating, temperature)
        for number, (temperature, rating) in enumerate(examples, start=1)
    ]


class PerfectCupTests(TestCase):
    def test_uses_a_recorded_reference_when_temperature_passes_validation(self) -> None:
        older = [(67.0, 10), (50.0, 5)] + [(61.0, 9), (50.0, 5)] * 6
        newer = [(50.0, 6), (59.0, 8), (51.0, 6), (60.0, 9), (52.0, 6), (61.0, 9)]
        cup = select_perfect_cup(rated_brews(older + newer))
        self.assertEqual(cup.method, "learned_temperature")
        assert cup.source is not None
        self.assertEqual(cup.source.reading_id, 20)

    def test_uses_highest_rating_when_newer_brews_disagree_with_the_model(self) -> None:
        older = [(67.0, 10), (50.0, 5)] + [(61.0, 9), (50.0, 5)] * 6
        newer = [(61.0, 5), (50.0, 9)] * 3
        cup = select_perfect_cup(rated_brews(older + newer))
        self.assertEqual(cup.method, "highest_rated")
        assert cup.source is not None
        self.assertEqual(cup.source.reading_id, 1)

    def test_ratings_without_temperature_unlock_reference_but_cannot_train(
        self,
    ) -> None:
        cup = select_perfect_cup(rated_brews([(None, 9)] * 20))
        self.assertEqual(cup.rated_count, 20)
        self.assertEqual(cup.method, "highest_rated")
        assert cup.source is not None
        self.assertEqual(cup.source.reading_id, 20)

"""Behavior tests for Live, saved brew profiles, and legacy imports."""

import io
import json
import os
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack
from datetime import UTC, datetime, timedelta
from unittest import TestCase
from unittest.mock import patch
from urllib.parse import parse_qsl, urlencode, urlsplit
from uuid import uuid4

from fastapi.testclient import TestClient
from psycopg import connect, sql

from backend.database import connect_database
from backend.main import create_app
from backend.store_readings import (
    MAX_SAMPLE_NOTES_LENGTH,
    ReadingStore,
    SampleSummary,
    main,
)
from backend.tds import (
    REFERENCE_DEVICE_ID,
    REFERENCE_DILUTIONS,
    REFERENCE_SAMPLE_ID,
    WATER_SAMPLE_ID,
)
from firmware.convert_readings import ReadingRecord, convert_reading


def firmware_reading(
    sequence: int, temperature_c: float | None
) -> dict[str, int | float | None]:
    return {
        "sequence": sequence,
        "uptime_ms": sequence * 1000,
        "temperature_c": temperature_c,
        "broadband_counts": 500,
        "infrared_counts": 0,
        "gain": 25,
        "integration_ms": 100,
        "raw_adc": None,
        "voltage_mv": None,
    }


class DatabaseConfigurationTests(TestCase):
    def test_api_and_importer_require_a_postgres_url(self) -> None:
        for database_url in ("", "not-a-postgres-url"):
            with (
                self.subTest(database_url=database_url),
                patch.dict(os.environ, {"DATABASE_URL": database_url}),
            ):
                with (
                    self.assertRaisesRegex(ValueError, "Set DATABASE_URL"),
                    TestClient(create_app()),
                ):
                    pass
                with self.assertLogs("backend.store_readings", level="ERROR") as logs:
                    self.assertEqual(
                        main(["--device-id", "sensor-1", "--sample-id", "capture"]), 1
                    )
                self.assertIn("Set DATABASE_URL", logs.output[0])


class BrewApiTests(TestCase):
    def setUp(self) -> None:
        database_url = os.getenv("TEST_DATABASE_URL")
        if not database_url:
            self.fail("Set TEST_DATABASE_URL to a dedicated Postgres test database")
        schema_name = f"brew_test_{uuid4().hex}"
        schema = sql.Identifier(schema_name)
        with connect(database_url, autocommit=True) as connection:
            connection.execute(sql.SQL("CREATE SCHEMA {}").format(schema))
            self.addCleanup(self.drop_schema, database_url, schema)

        url = urlsplit(database_url)
        options = dict(parse_qsl(url.query))
        options["options"] = f"-csearch_path={schema_name}"
        self.database_url = url._replace(query=urlencode(options)).geturl()
        self.enterContext(patch.dict(os.environ, {"DATABASE_URL": self.database_url}))
        self.app_lifespan = self.enterContext(ExitStack())
        self.client = self.app_lifespan.enter_context(TestClient(create_app()))

    @staticmethod
    def drop_schema(database_url: str, schema: sql.Identifier) -> None:
        with connect(database_url, autocommit=True) as connection:
            connection.execute(sql.SQL("DROP SCHEMA {} CASCADE").format(schema))

    def test_demo_repeats_model_selection_without_saving_samples(self) -> None:
        demo = self.client.get("/api/perfect-cup/demo")
        self.assertEqual(demo.status_code, 200, demo.text)
        result = demo.json()
        self.assertEqual(len(result["brews"]), 20)
        self.assertEqual(result["selection"]["method"], "learned_preference")
        self.assertEqual(result, self.client.get("/api/perfect-cup/demo").json())
        self.assertEqual(self.client.get("/api/perfect-cup").json()["rated_count"], 0)
        self.assertEqual(self.client.get("/api/samples").json(), [])

    def test_perfect_cup_counts_rated_brews_across_capture_ids(self) -> None:
        def rate(device_id: str, sample_id: str, rating: int) -> None:
            response = self.client.put(
                "/api/samples/rating",
                params={"device_id": device_id, "sample_id": sample_id},
                json={"rating": rating},
            )
            self.assertEqual(response.status_code, 200, response.text)

        self.ingest((1, 63.0), device_id="usb-import", sample_id="brew-1", live=False)
        rate("usb-import", "brew-1", 8)
        empty_reading = {
            **firmware_reading(1, None),
            "broadband_counts": None,
            "infrared_counts": None,
        }
        with connect_database(self.database_url) as connection:
            store = ReadingStore(connection)
            store.insert(
                {
                    **convert_reading(empty_reading),
                    "device_id": "sensor-1",
                    "sample_id": "missing",
                    "processed_at_utc": datetime.now(UTC).isoformat(),
                }
            )
            demo = store.insert_simulated(
                {
                    **convert_reading(firmware_reading(1, 65.0)),
                    "device_id": "sensor-1",
                    "sample_id": "demo",
                    "processed_at_utc": datetime.now(UTC).isoformat(),
                },
                "Demo",
            )
        rate("sensor-1", "missing", 10)

        self.ingest((1, 57.0), sample_id="unrated", live=False)
        for number, rating in enumerate((9, 4, 9), start=1):
            sample_id = f"brew-{number}"
            self.ingest((1, 61.0), (2, 59.8), sample_id=sample_id, live=False)
            rate("sensor-1", sample_id, rating)

        locked = self.client.get("/api/perfect-cup")
        self.assertEqual(locked.status_code, 200, locked.text)
        self.assertEqual(
            locked.json(),
            {
                "rated_count": 4,
                "explanation": [],
                "required_ratings": 5,
                "method": None,
                "source": None,
            },
        )

        rate(demo.device_id, demo.sample_id, 10)
        unlocked = self.client.get("/api/perfect-cup")
        self.assertEqual(unlocked.status_code, 200, unlocked.text)
        self.assertEqual(unlocked.headers["Cache-Control"], "no-store")
        self.assertEqual(unlocked.json()["rated_count"], 5)
        self.assertEqual(unlocked.json()["method"], "highest_rated")
        source = unlocked.json()["source"]
        self.assertEqual(
            (source["device_id"], source["sample_id"]), (demo.device_id, demo.sample_id)
        )
        profile = self.client.get("/api/samples/profile", params=source)
        self.assertEqual(profile.status_code, 200, profile.text)
        self.assertEqual(profile.json()["temperature_c"], 65.0)

        rate(demo.device_id, demo.sample_id, 7)
        updated_source = self.client.get("/api/perfect-cup").json()["source"]
        self.assertEqual(
            (updated_source["device_id"], updated_source["sample_id"]),
            ("sensor-1", "brew-3"),
        )

    def test_perfect_cup_uses_stored_optical_readings_to_select_a_reference(
        self,
    ) -> None:
        for number in range(1, 21):
            favorite = number % 2 == 0
            saved = self.client.post(
                "/api/bluetooth/samples",
                json={
                    "device_id": "sensor-1",
                    "received_at": "2026-11-24T15:00:00Z",
                    "name": f"Brew {number}",
                    "reading": {
                        **firmware_reading(number, 60.0),
                        "broadband_counts": 1000 if favorite else 100,
                    },
                },
            )
            self.assertEqual(saved.status_code, 201, saved.text)
            brew = saved.json()
            rating = self.client.put(
                "/api/samples/rating",
                params={"device_id": brew["device_id"], "sample_id": brew["sample_id"]},
                json={"rating": 10 if number == 1 else 9 if favorite else 5},
            )
            self.assertEqual(rating.status_code, 200, rating.text)

        cup = self.client.get("/api/perfect-cup")
        self.assertEqual(cup.status_code, 200, cup.text)
        self.assertEqual(cup.json()["method"], "learned_preference")
        profile = self.client.get("/api/samples/profile", params=cup.json()["source"])
        self.assertEqual(profile.status_code, 200, profile.text)
        self.assertEqual(profile.json()["display_name"], "Brew 20")

    def test_retains_demo_and_bluetooth_history_after_restart(self) -> None:
        self.assertEqual(self.client.get("/api/health").json(), {"status": "ok"})
        demo = self.client.post("/api/recordings", json={"name": "Demo"})
        self.assertEqual(demo.status_code, 201, demo.text)
        demo_brew = demo.json()
        self.assertEqual(demo_brew["tds"]["source"], "simulated")
        demo_profile = self.client.get(
            "/api/samples/profile",
            params={
                "device_id": demo_brew["device_id"],
                "sample_id": demo_brew["sample_id"],
            },
        )
        self.assertEqual(demo_profile.json()["tds"], demo_brew["tds"])
        score = self.client.put(
            "/api/samples/rating",
            params={
                "device_id": demo_brew["device_id"],
                "sample_id": demo_brew["sample_id"],
            },
            json={"rating": 8},
        )
        self.assertEqual(score.status_code, 200, score.text)

        payload = {
            "device_id": "sensor-1",
            "received_at": "2026-11-24T15:00:00Z",
            "name": " Bluetooth brew ",
            "reading": {**firmware_reading(7, 29.4), "sequence": 1 << 31},
        }
        with ThreadPoolExecutor(max_workers=2) as executor:
            requests = [
                executor.submit(
                    self.client.post, "/api/bluetooth/samples", json=payload
                )
                for _ in range(2)
            ]
            first, second = [request.result() for request in requests]
        self.assertEqual(first.status_code, 201, first.text)
        self.assertEqual(second.status_code, 201, second.text)
        saved = first.json()
        self.assertEqual(second.json(), saved)

        self.app_lifespan.close()
        with TestClient(create_app()) as client:
            self.assertEqual(
                client.get("/api/samples").json(),
                [saved, {**demo_brew, "rating": 8}],
            )
            profile = client.get(
                "/api/samples/profile",
                params={
                    "device_id": saved["device_id"],
                    "sample_id": saved["sample_id"],
                },
            )
            self.assertEqual(profile.status_code, 200, profile.text)
            self.assertEqual(profile.json()["temperature_c"], 29.4)

    def test_saved_tds_is_backfilled_and_uses_the_stored_reference(self) -> None:
        sample_identities = [
            (REFERENCE_DEVICE_ID, sample_id) for sample_id, _ in REFERENCE_DILUTIONS
        ]
        sample_identities.append(("other-device", REFERENCE_SAMPLE_ID))
        with connect_database(self.database_url) as connection:
            store = ReadingStore(connection)
            for device_id, sample_id in sample_identities:
                store.save_bluetooth_sample(
                    {
                        **convert_reading(firmware_reading(1, 25.0)),
                        "device_id": device_id,
                        "sample_id": sample_id,
                        "processed_at_utc": datetime.now(UTC).isoformat(),
                    },
                    "Test brew",
                )
            store.initialize()

        summaries = self.client.get("/api/samples").json()
        by_identity = {
            (sample["device_id"], sample["sample_id"]): sample["tds"]
            for sample in summaries
        }
        for (sample_id, _), fraction in zip(
            REFERENCE_DILUTIONS, (0.0125, 0.00625, 0.0), strict=True
        ):
            with self.subTest(sample_id=sample_id):
                expected = {"fraction": fraction, "source": "dilution"}
                self.assertEqual(by_identity[REFERENCE_DEVICE_ID, sample_id], expected)
                profile = self.client.get(
                    "/api/samples/profile",
                    params={"device_id": REFERENCE_DEVICE_ID, "sample_id": sample_id},
                )
                self.assertEqual(profile.json()["tds"], expected)
        self.assertIsNone(by_identity["other-device", REFERENCE_SAMPLE_ID])

        with connect_database(self.database_url) as connection:
            connection.execute(
                "UPDATE tds_references SET tds_fraction = %s WHERE device_id = %s AND sample_id = %s",
                (0.015, REFERENCE_DEVICE_ID, REFERENCE_SAMPLE_ID),
            )
            ReadingStore(connection).initialize()

        updated = self.client.get("/api/samples").json()
        self.assertEqual(
            {
                sample["sample_id"]: sample["tds"]["fraction"]
                for sample in updated
                if sample["device_id"] == REFERENCE_DEVICE_ID
            },
            {
                sample_id: 0.015 * coffee_fraction
                for sample_id, coffee_fraction in REFERENCE_DILUTIONS
            },
        )

    def test_estimates_tds_for_saved_brews_with_matching_optics(self) -> None:
        with connect_database(self.database_url) as connection:
            store = ReadingStore(connection)

            def save(
                sample_id: str,
                counts: int | None,
                *,
                gain: int = 25,
                device_id: str = REFERENCE_DEVICE_ID,
            ) -> SampleSummary:
                return store.save_bluetooth_sample(
                    {
                        **convert_reading(
                            {
                                **firmware_reading(1, 25.0),
                                "broadband_counts": counts,
                                "gain": gain,
                            }
                        ),
                        "device_id": device_id,
                        "sample_id": sample_id,
                        "processed_at_utc": datetime.now(UTC).isoformat(),
                    },
                    sample_id,
                )

            self.assertIsNone(save("existing", 199).tds)
            save(REFERENCE_SAMPLE_ID, 125)
            save(WATER_SAMPLE_ID, 236)
            store.initialize()
            dark = save("dark", 17)
            self.assertIsNotNone(dark.tds)
            assert dark.tds is not None
            self.assertEqual((dark.tds.fraction, dark.tds.source), (0.0125, "optical"))
            save("brighter-than-water", 240)
            save("different-gain", 199, gain=1)
            save("different-device", 199, device_id="other-device")
            save("missing", None)
            save("saturated", 65535)

        samples = {
            sample["sample_id"]: sample
            for sample in self.client.get("/api/samples").json()
        }
        estimate = samples["existing"]["tds"]
        self.assertEqual(estimate["source"], "optical")
        self.assertAlmostEqual(estimate["fraction"], 0.0125 / 3)
        self.assertEqual(
            samples["brighter-than-water"]["tds"], {"fraction": 0, "source": "optical"}
        )
        for sample_id in ("different-gain", "different-device", "missing", "saturated"):
            self.assertIsNone(samples[sample_id]["tds"], sample_id)

        params = {"device_id": REFERENCE_DEVICE_ID, "sample_id": "existing"}
        self.assertEqual(
            self.client.get("/api/samples/profile", params=params).json()["tds"],
            estimate,
        )
        self.client.delete(
            "/api/samples", params={**params, "sample_id": WATER_SAMPLE_ID}
        ).raise_for_status()
        self.assertIsNone(
            self.client.get("/api/samples/profile", params=params).json()["tds"]
        )

    def ingest(
        self,
        *readings: tuple[int, float | None],
        device_id: str = "sensor-1",
        sample_id: str = "capture",
        live: bool = True,
    ) -> None:
        source = io.StringIO(
            "\n".join(
                json.dumps(firmware_reading(sequence, value))
                for sequence, value in readings
            )
        )
        arguments = [
            "--device-id",
            device_id,
            "--sample-id",
            sample_id,
        ]
        if live:
            arguments.append("--live")
        with patch("sys.stdin", source):
            self.assertEqual(main(arguments), 0)

    def test_ratings_migrate_and_persist_by_brew(self) -> None:
        self.ingest((1, 25.0), device_id="sensor-1", live=False)
        self.ingest((1, 26.0), device_id="sensor-2", live=False)
        with connect_database(self.database_url) as connection:
            connection.execute("DROP TABLE sample_ratings")

        brew = {"device_id": "sensor-1", "sample_id": "capture"}
        route = "/api/samples/rating"
        with TestClient(create_app()) as client:
            profile = client.get("/api/samples/profile", params=brew).json()
            self.assertIsNone(profile["rating"])

            for invalid in (0, 11, 5.5, "8", True, None):
                with self.subTest(rating=invalid):
                    response = client.put(route, params=brew, json={"rating": invalid})
                    self.assertEqual(response.status_code, 422)

            missing = client.put(
                route, params={**brew, "device_id": "missing"}, json={"rating": 5}
            )
            self.assertEqual(missing.status_code, 404)

            for rating in (1, 10, 10):
                response = client.put(route, params=brew, json={"rating": rating})
                self.assertEqual(response.status_code, 200, response.text)
                self.assertEqual(response.json(), {"rating": rating})

        with TestClient(create_app()) as client:
            history = client.get("/api/samples").json()
            self.assertEqual(
                {sample["device_id"]: sample["rating"] for sample in history},
                {"sensor-1": 10, "sensor-2": None},
            )
            profile = client.get("/api/samples/profile", params=brew).json()
            self.assertEqual(profile["rating"], 10)
            self.assertIsNone(profile["recorded_at_utc"])

    def test_delete_brew_removes_saved_data_and_persists_after_reopening(self) -> None:
        self.ingest((1, 62.0), (2, 61.5))
        latest = self.client.get("/api/live").json()["latest"]
        saved = self.client.post(
            "/api/live/samples",
            json={
                "device_id": latest["device_id"],
                "reading_id": latest["reading_id"],
                "name": "Brew to delete",
            },
        )
        self.assertEqual(saved.status_code, 201, saved.text)
        self.assertEqual(saved.json()["reading_count"], 2)
        brew = {
            "device_id": saved.json()["device_id"],
            "sample_id": saved.json()["sample_id"],
        }
        self.ingest(
            (1, 26.0), device_id="sensor-2", sample_id=brew["sample_id"], live=False
        )
        for path, body in (
            ("rating", {"rating": 9}),
            ("notes", {"notes": "Tasting notes"}),
        ):
            response = self.client.put(f"/api/samples/{path}", params=brew, json=body)
            self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(self.client.get("/api/perfect-cup").json()["rated_count"], 1)

        for _ in range(2):
            deleted = self.client.delete("/api/samples", params=brew)
            self.assertEqual(deleted.status_code, 200, deleted.text)
            self.assertEqual(deleted.json(), {"deleted": True})

        with TestClient(create_app()) as reopened:
            history = reopened.get("/api/samples").json()
            self.assertEqual(
                [(sample["device_id"], sample["sample_id"]) for sample in history],
                [("sensor-2", brew["sample_id"])],
            )
            self.assertEqual(
                reopened.get("/api/samples/profile", params=brew).status_code, 404
            )
            self.assertEqual(reopened.get("/api/perfect-cup").json()["rated_count"], 0)
            self.assertEqual(
                reopened.get("/api/live").json()["latest"]["reading_id"],
                latest["reading_id"],
            )

        with connect_database(self.database_url) as connection:
            for table in (
                "readings",
                "sample_metadata",
                "sample_ratings",
                "sample_notes",
            ):
                row = connection.execute(
                    sql.SQL(
                        "SELECT count(*) FROM {} WHERE device_id = %s AND sample_id = %s"
                    ).format(sql.Identifier(table)),
                    (brew["device_id"], brew["sample_id"]),
                ).fetchone()
                self.assertEqual(row, {"count": 0}, table)

    def test_notes_migrate_and_persist_by_brew(self) -> None:
        self.ingest((1, 25.0), (2, 25.5), device_id="sensor-1", live=False)
        self.ingest((1, 26.0), device_id="sensor-2", live=False)
        self.app_lifespan.close()
        with connect_database(self.database_url) as connection:
            connection.execute("DROP TABLE sample_notes")

        brew = {"device_id": "sensor-1", "sample_id": "capture"}
        other_brew = {**brew, "device_id": "sensor-2"}
        profile_route = "/api/samples/profile"
        notes_route = "/api/samples/notes"
        notes = "Café with a cherry aroma ☕\nGrind finer next time."

        with TestClient(create_app()) as client:
            self.assertEqual(client.get(profile_route, params=brew).json()["notes"], "")
            rating = client.put("/api/samples/rating", params=brew, json={"rating": 8})
            self.assertEqual(rating.status_code, 200, rating.text)
            history = client.get("/api/samples").json()
            for value in ("First draft", notes, notes):
                saved = client.put(notes_route, params=brew, json={"notes": value})
                self.assertEqual(saved.status_code, 200, saved.text)
                self.assertEqual(saved.json(), {"notes": value})
            self.assertEqual(client.get("/api/samples").json(), history)

            for invalid in (
                None,
                42,
                "bad\x00note",
                "x" * (MAX_SAMPLE_NOTES_LENGTH + 1),
            ):
                with self.subTest(invalid=type(invalid).__name__):
                    response = client.put(
                        notes_route, params=brew, json={"notes": invalid}
                    )
                    self.assertEqual(response.status_code, 422, response.text)
            missing = client.put(
                notes_route,
                params={**brew, "device_id": "missing"},
                json={"notes": notes},
            )
            self.assertEqual(missing.status_code, 404, missing.text)

        with TestClient(create_app()) as client:
            profile = client.get(profile_route, params=brew).json()
            self.assertEqual(profile["notes"], notes)
            self.assertEqual(profile["rating"], 8)
            pinned = client.get(
                profile_route, params={**brew, "reading_id": profile["reading_id"] - 1}
            )
            self.assertEqual(pinned.json()["notes"], notes)
            self.assertEqual(
                client.get(profile_route, params=other_brew).json()["notes"], ""
            )
            cleared = client.put(notes_route, params=brew, json={"notes": ""})
            self.assertEqual(cleared.status_code, 200, cleared.text)
            self.assertEqual(client.get(profile_route, params=brew).json()["notes"], "")

    def test_imports_and_demos_are_available_without_a_live_feed(self) -> None:
        self.ingest((1, 25.0), live=False)
        demo = self.client.post("/api/recordings", json={"name": "Demo"})
        self.assertEqual(demo.status_code, 201)
        self.assertTrue(demo.json()["is_simulated"])

        response = self.client.get("/api/live")
        self.assertEqual(response.json(), {"latest": None, "fresh_for_ms": 0})
        self.assertEqual(response.headers["Cache-Control"], "no-store")

        history = self.client.get("/api/samples").json()
        self.assertEqual(
            [sample["display_name"] for sample in history], ["Demo", "capture"]
        )
        self.assertIsNone(history[1]["recorded_at_utc"])
        self.assertIsNotNone(history[1]["latest_processed_at_utc"])

    def test_bluetooth_save_persists_the_snapshot_for_history(self) -> None:
        payload = {
            "device_id": "sensor-1",
            "received_at": "2026-11-24T15:00:00Z",
            "name": " Bluetooth brew ",
            "reading": firmware_reading(7, 29.4),
        }
        route = "/api/bluetooth/samples"
        first = self.client.post(route, json=payload)
        self.assertEqual(first.status_code, 201, first.text)
        saved = first.json()
        self.assertEqual(saved["recorded_at_utc"], "2026-11-24T15:00:00+00:00")
        self.assertFalse(saved["is_simulated"])
        self.assertEqual(saved["reading_count"], 1)
        conflict = self.client.post(route, json={**payload, "name": "Another brew"})
        self.assertEqual(conflict.status_code, 409)
        self.assertEqual(
            conflict.json(), {"detail": "This sensor reading is already saved."}
        )
        self.assertEqual(self.client.get("/api/samples").json(), [saved])
        self.assertIsNone(self.client.get("/api/live").json()["latest"])

        profile = self.client.get(
            "/api/samples/profile",
            params={"device_id": saved["device_id"], "sample_id": saved["sample_id"]},
        ).json()
        self.assertEqual(profile["display_name"], "Bluetooth brew")
        self.assertEqual(profile["temperature_c"], 29.4)
        self.assertEqual(profile["optical"]["infrared_counts"], 0)

    def test_bluetooth_save_rejects_invalid_readings(self) -> None:
        payload = {
            "device_id": "sensor-1",
            "received_at": "2026-11-24T15:00:00Z",
            "name": "Bluetooth brew",
        }
        for reading in (
            firmware_reading(7, 126.0),
            {**firmware_reading(7, 29.4), "sequence": 1 << 64},
        ):
            with self.subTest(reading=reading):
                response = self.client.post(
                    "/api/bluetooth/samples", json={**payload, "reading": reading}
                )
                self.assertEqual(response.status_code, 422)
        self.assertEqual(self.client.get("/api/samples").json(), [])

    def test_live_save_pins_the_displayed_reading_and_preceding_nulls(self) -> None:
        self.ingest((1, 62.1), (2, None), (3, 62.4))
        live = self.client.get("/api/live").json()
        self.assertGreater(live["fresh_for_ms"], 0)
        self.assertEqual(self.client.get("/api/samples").json(), [])

        displayed = live["latest"]
        self.ingest((4, 71.3))
        payload = {
            "device_id": displayed["device_id"],
            "reading_id": displayed["reading_id"],
            "name": " First brew ",
        }
        response = self.client.post("/api/live/samples", json=payload)
        self.assertEqual(response.status_code, 201, response.text)
        sample = response.json()
        self.assertEqual(sample["display_name"], "First brew")
        self.assertEqual(sample["reading_count"], 3)
        self.assertFalse(sample["is_simulated"])

        profile = self.client.get(
            "/api/samples/profile",
            params={
                "device_id": sample["device_id"],
                "sample_id": sample["sample_id"],
                "reading_id": sample["latest_reading_id"],
            },
        ).json()
        self.assertEqual(profile["temperature_c"], 62.4)
        self.assertEqual(profile["optical"]["infrared_counts"], 0)
        self.assertIsNone(profile["electrical_signal_mv"])
        self.assertEqual(
            profile["temperatures"],
            [
                {"elapsed_ms": 0, "temperature_c": 62.1},
                {"elapsed_ms": 1000, "temperature_c": None},
                {"elapsed_ms": 2000, "temperature_c": 62.4},
            ],
        )

        conflict = self.client.post(
            "/api/live/samples", json={**payload, "name": "Another name"}
        )
        self.assertEqual(conflict.status_code, 409)
        self.assertEqual(
            conflict.json(), {"detail": "This sensor reading is already saved."}
        )
        self.assertEqual(self.client.get("/api/samples").json(), [sample])

    def test_stale_input_keeps_the_last_reading_without_freshness(self) -> None:
        reading: ReadingRecord = {
            **convert_reading(firmware_reading(1, 45.0)),
            "device_id": "sensor-1",
            "sample_id": "capture",
            "processed_at_utc": (datetime.now(UTC) - timedelta(minutes=1)).isoformat(),
        }
        with connect_database(self.database_url) as connection:
            ReadingStore(connection).insert_live(reading)

        live = self.client.get("/api/live").json()
        self.assertEqual(live["fresh_for_ms"], 0)
        self.assertEqual(live["latest"]["temperature_c"], 45.0)

    def test_window_excludes_other_devices_and_pre_restart_measurements(self) -> None:
        self.ingest((40, 70.0), (41, 71.0))
        self.ingest((10, 30.0), device_id="sensor-2")
        self.ingest((1, 60.0), (2, 61.0))
        live = self.client.get("/api/live").json()["latest"]
        self.assertEqual(live["device_id"], "sensor-1")
        self.assertEqual(
            live["temperatures"],
            [
                {"elapsed_ms": 0, "temperature_c": 60.0},
                {"elapsed_ms": 1000, "temperature_c": 61.0},
            ],
        )
        wrong_device = self.client.post(
            "/api/live/samples",
            json={
                "device_id": "sensor-2",
                "reading_id": live["reading_id"],
                "name": "Wrong device",
            },
        )
        self.assertEqual(wrong_device.status_code, 404)

    def test_duplicate_requests_create_one_brew_and_retry_after_live_pruning(
        self,
    ) -> None:
        self.ingest((1, 60.0), (2, 61.0))
        reading_id = self.client.get("/api/live").json()["latest"]["reading_id"]
        payload = {
            "device_id": "sensor-1",
            "reading_id": reading_id,
            "name": " Saved brew ",
        }

        def save() -> dict[str, object]:
            response = self.client.post("/api/live/samples", json=payload)
            self.assertEqual(response.status_code, 201, response.text)
            return response.json()

        with ThreadPoolExecutor(max_workers=2) as pool:
            first_request = pool.submit(save)
            second_request = pool.submit(save)
            first = first_request.result()
            self.assertEqual(second_request.result(), first)

        with patch("backend.store_readings.LIVE_RETENTION_READINGS", 2):
            self.ingest((3, 62.0), (4, 63.0))
        self.assertEqual(save(), first)
        self.assertEqual(self.client.get("/api/samples").json(), [first])
        self.assertEqual(first["reading_count"], 2)
        expired = self.client.post(
            "/api/live/samples", json={**payload, "reading_id": reading_id - 1}
        )
        self.assertEqual(expired.status_code, 404)
        self.assertEqual(expired.json(), {"detail": "This sensor reading has expired."})

    def test_invalid_save_request_returns_validation_error(self) -> None:
        response = self.client.post(
            "/api/live/samples",
            json={
                "device_id": "sensor-1",
                "reading_id": 2**63,
                "name": "Brew",
            },
        )
        self.assertEqual(response.status_code, 422)

    def test_imported_brews_keep_device_scope_and_support_pinned_profiles(self) -> None:
        self.ingest((1, 22.1), (2, 22.2), live=False)
        self.ingest((1, 44.0), device_id="sensor-2", live=False)
        first = self.client.get("/api/samples", params={"limit": 1}).json()[0]
        second = self.client.get(
            "/api/samples", params={"limit": 1, "offset": 1}
        ).json()[0]
        self.assertEqual(
            (first["device_id"], second["device_id"]), ("sensor-2", "sensor-1")
        )
        self.assertEqual(second["reading_count"], 2)

        parameters = {
            "device_id": second["device_id"],
            "sample_id": second["sample_id"],
            "reading_id": second["latest_reading_id"] - 1,
        }
        pinned = self.client.get("/api/samples/profile", params=parameters).json()
        self.assertEqual(pinned["temperature_c"], 22.1)
        self.assertEqual(
            pinned["temperatures"], [{"elapsed_ms": 0, "temperature_c": 22.1}]
        )
        wrong_device = self.client.get(
            "/api/samples/profile", params={**parameters, "device_id": "sensor-2"}
        )
        self.assertEqual(wrong_device.status_code, 404)

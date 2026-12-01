import sqlite3
import tempfile
import threading
import unittest
from contextlib import closing
from datetime import datetime, timedelta, timezone
from pathlib import Path

from backend.school_name_store import MAX_ENTRIES, SchoolNameStore


class SchoolNameStoreTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.path = Path(self.temp.name) / "school-names.sqlite"
        self.store = SchoolNameStore(self.path)

    def tearDown(self):
        self.store.close()
        self.temp.cleanup()

    @staticmethod
    def meal_school(code, name):
        return {"id": f"B10:{code:07d}", "name": name}

    def test_persistence_keeps_source_names_separate_after_restart(self):
        timetable_id = "1234:Sample High School"
        meal = self.meal_school(1234567, "Meal School")
        self.store.observe("timetable", [{"id": timetable_id, "name": "Sample High School"}])
        self.store.observe("meals", [meal])
        self.store.close()

        reopened = SchoolNameStore(self.path)
        self.addCleanup(reopened.close)
        self.assertEqual(reopened.names({
            "timetable": {timetable_id},
            "meals": {meal["id"]},
        }), {
            ("timetable", timetable_id): "Sample High School",
            ("meals", meal["id"]): "Meal School",
        })

    def test_observe_rejects_invalid_batch_without_partial_write(self):
        valid = self.meal_school(1234567, "Meal School")
        with self.assertRaises(ValueError):
            self.store.observe("meals", [valid, {"id": "bad", "name": "Bad"}])
        with self.assertRaises(ValueError):
            self.store.observe("unknown", [valid])
        with self.assertRaises(ValueError):
            self.store.observe("timetable", [{"id": "1234:School", "name": "Other"}])
        self.assertEqual(self.store.names({"meals": {valid["id"]}}), {})

    def test_invalid_names_and_identifier_queries_are_rejected(self):
        for name in ("", " padded ", "line\nbreak", "x" * 51):
            with self.subTest(name=name), self.assertRaises(ValueError):
                self.store.observe("meals", [{"id": "B10:1234567", "name": name}])
        with self.assertRaises(ValueError):
            self.store.names({"meals": "B10:1234567"})
        with self.assertRaises(ValueError):
            self.store.names({"meals": {"not-a-neis-id"}})

    def test_same_batch_conflicts_are_hidden_and_reported(self):
        school_id = "B10:1234567"
        self.store.observe("meals", [
            {"id": school_id, "name": "First Name"},
            {"id": school_id, "name": "Second Name"},
        ])
        self.assertEqual(self.store.names({"meals": {school_id}}), {})
        names, conflicts = self.store.names({"meals": {school_id}}, with_conflicts=True)
        self.assertEqual(names, {})
        self.assertEqual(conflicts, {("meals", school_id)})

    def test_previous_name_conflict_tombstone_blocks_fresh_cache_and_survives_restart(self):
        school_id = "B10:1234567"
        key = ("meals", school_id)
        self.store.observe("meals", [{"id": school_id, "name": "Previous Name"}])
        self.store.observe("meals", [{"id": school_id, "name": "New Name"}])
        self.store.observe("meals", [{"id": school_id, "name": "New Name"}])
        self.store.close()

        reopened = SchoolNameStore(self.path)
        self.addCleanup(reopened.close)
        persistent_names, conflicts = reopened.names(
            {"meals": {school_id}}, with_conflicts=True
        )
        fresh_cache_names = {key: "New Name"}
        merged = {**fresh_cache_names, **persistent_names}
        for conflicted_key in conflicts:
            merged.pop(conflicted_key, None)
        self.assertEqual(persistent_names, {})
        self.assertEqual(conflicts, {key})
        self.assertEqual(merged, {})

    def test_expired_display_name_is_retained_for_conflict_detection(self):
        school_id = "B10:1234567"
        self.store.observe("meals", [{"id": school_id, "name": "Old Name"}])
        old_time = (datetime.now(timezone.utc) - timedelta(days=31)).isoformat()
        with closing(sqlite3.connect(self.path)) as db:
            db.execute("UPDATE school_names SET observed_at=?", (old_time,))
            db.commit()
        self.assertEqual(self.store.names({"meals": {school_id}}), {})
        self.store.observe("meals", [{"id": school_id, "name": "New Name"}])
        self.assertEqual(self.store.names({"meals": {school_id}}, with_conflicts=True),
                         ({}, {("meals", school_id)}))

    def test_concurrent_conflicting_observations_never_choose_a_name(self):
        school_id = "B10:1234567"
        barrier = threading.Barrier(3)
        errors = []

        def observe(name):
            try:
                barrier.wait()
                self.store.observe("meals", [{"id": school_id, "name": name}])
            except Exception as exc:
                errors.append(exc)

        threads = [
            threading.Thread(target=observe, args=("Name One",)),
            threading.Thread(target=observe, args=("Name Two",)),
        ]
        for thread in threads:
            thread.start()
        barrier.wait()
        for thread in threads:
            thread.join()
        self.assertEqual(errors, [])
        names, conflicts = self.store.names({"meals": {school_id}}, with_conflicts=True)
        self.assertEqual(names, {})
        self.assertEqual(conflicts, {("meals", school_id)})

    def test_conflict_tombstone_outlives_names_until_90_day_expiry(self):
        school_id = "B10:1234567"
        self.store.observe("meals", [{"id": school_id, "name": "Old Name"}])
        self.store.observe("meals", [{"id": school_id, "name": "Conflicting Name"}])
        old_but_in_log_retention = (
            datetime.now(timezone.utc) - timedelta(days=30, seconds=1)
        ).isoformat()
        with closing(sqlite3.connect(self.path)) as db:
            db.execute(
                "UPDATE school_names SET observed_at=? WHERE school_id=?",
                (old_but_in_log_retention, school_id),
            )
            db.commit()
        self.assertEqual(self.store.names({"meals": {school_id}}), {})
        self.assertEqual(
            self.store.names({"meals": {school_id}}, with_conflicts=True),
            ({}, {("meals", school_id)}),
        )

        expired_tombstone = (
            datetime.now(timezone.utc) - timedelta(days=90, seconds=1)
        ).isoformat()
        with closing(sqlite3.connect(self.path)) as db:
            db.execute(
                "UPDATE school_names SET observed_at=? WHERE school_id=?",
                (expired_tombstone, school_id),
            )
            db.commit()
        self.assertEqual(
            self.store.names({"meals": {school_id}}, with_conflicts=True),
            ({}, set()),
        )

        self.store.observe("meals", [{"id": school_id, "name": "Reverified Name"}])
        self.assertEqual(self.store.names({"meals": {school_id}}), {
            ("meals", school_id): "Reverified Name",
        })

    def test_regular_mapping_expires_after_30_days(self):
        school_id = "B10:1234567"
        self.store.observe("meals", [{"id": school_id, "name": "Meal School"}])
        expired = (datetime.now(timezone.utc) - timedelta(days=30, seconds=1)).isoformat()
        with closing(sqlite3.connect(self.path)) as db:
            db.execute(
                "UPDATE school_names SET observed_at=? WHERE school_id=?",
                (expired, school_id),
            )
            db.commit()
        self.assertEqual(self.store.names({"meals": {school_id}}), {})
        self.store.observe("meals", [{"id": school_id, "name": "Meal School"}])
        self.assertEqual(self.store.names({"meals": {school_id}}), {
            ("meals", school_id): "Meal School",
        })

    def test_capacity_never_evicts_live_mappings_or_conflicts(self):
        schools = [self.meal_school(index, f"School {index}") for index in range(1, MAX_ENTRIES + 1)]
        self.store.observe("meals", schools)
        conflicted_id = schools[0]["id"]
        self.store.observe("meals", [
            {"id": conflicted_id, "name": "Renamed School"},
        ])
        with self.assertRaises(OverflowError):
            self.store.observe("meals", [self.meal_school(MAX_ENTRIES + 1, "Extra School")])

        with closing(sqlite3.connect(self.path)) as db:
            count = db.execute("SELECT COUNT(*) FROM school_names").fetchone()[0]
            state = db.execute(
                "SELECT name, ambiguous FROM school_names WHERE datatype='meals' AND school_id=?",
                (conflicted_id,),
            ).fetchone()
        self.assertEqual(count, MAX_ENTRIES)
        self.assertEqual(state, (None, 1))
        self.assertEqual(self.store.names({"meals": {conflicted_id}}), {})


if __name__ == "__main__":
    unittest.main()

import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from backend import app


SUGGESTION = "OPENCIGAN_SUGGESTION_DB"
CLOUD = "OPENCIGAN_CLOUD_SETTINGS_DB"
MAPPING = "OPENCIGAN_SCHOOL_MAPPING_DB"
ACCESS = "OPENCIGAN_ACCESS_LOG_DB"
HISTORY = "OPENCIGAN_HISTORY_DB"
ANALYTICS = "OPENCIGAN_ANALYTICS_DB"
ENABLED = {"OPENCIGAN_SUGGESTIONS_ENABLED": "1", "OPENCIGAN_CLOUD_SETTINGS_ENABLED": "1"}


class PrivateDatabasePathTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.enterContext(patch.object(app, "_suggestion_instance", None))
        self.enterContext(patch.object(app, "_cloud_settings_instance", None))

    def test_explicit_private_path_collisions_are_rejected_in_both_directions(self):
        getters = {SUGGESTION: app._suggestion_store, CLOUD: app._cloud_settings_store,
                   MAPPING: app._school_name_mapping_path}
        shared = self.root / "shared.sqlite3"
        (self.root / "alias").mkdir()
        alias = self.root / "alias" / ".." / shared.name
        for first, second in ((SUGGESTION, CLOUD), (SUGGESTION, MAPPING), (CLOUD, MAPPING)):
            with self.subTest(first=first, second=second), patch.dict(
                os.environ, {**ENABLED, first: str(shared), second: str(alias)}, clear=True
            ):
                self.assertIsNone(getters[first]())
                self.assertIsNone(getters[second]())
                self.assertFalse(shared.exists())

    def test_derived_mapping_path_is_checked_against_other_databases(self):
        logs = self.root / "access.sqlite3"
        derived = Path(str(logs) + ".school-names.sqlite3")
        for key in (SUGGESTION, CLOUD, HISTORY, ANALYTICS):
            with self.subTest(key=key), patch.dict(
                os.environ, {**ENABLED, ACCESS: str(logs), key: str(derived)}, clear=True
            ):
                self.assertIsNone(app._school_name_mapping_path())
                if key == SUGGESTION:
                    self.assertIsNone(app._suggestion_store())
                if key == CLOUD:
                    self.assertIsNone(app._cloud_settings_store())
                self.assertFalse(derived.exists())

    def test_existing_hardlink_cannot_share_private_database(self):
        first = self.root / "first.sqlite3"
        second = self.root / "second.sqlite3"
        first.write_bytes(b"synthetic existing bytes")
        try:
            os.link(first, second)
        except OSError:
            self.skipTest("hard links unavailable")
        with patch.dict(os.environ, {**ENABLED, SUGGESTION: str(first), CLOUD: str(second)}, clear=True):
            self.assertIsNone(app._suggestion_store())
            self.assertIsNone(app._cloud_settings_store())
        self.assertEqual(first.read_bytes(), b"synthetic existing bytes")

    def test_distinct_paths_keep_normal_store_behavior_and_mapping_precedence(self):
        suggestions = self.root / "suggestions.sqlite3"
        cloud = self.root / "cloud.sqlite3"
        mapping = self.root / "mapping.sqlite3"
        with patch.dict(os.environ, {**ENABLED, SUGGESTION: str(suggestions), CLOUD: str(cloud),
                                     MAPPING: str(mapping), ACCESS: str(self.root / "logs.sqlite3")}, clear=True):
            self.assertEqual(app._school_name_mapping_path(), str(mapping))
            self.assertEqual(app._suggestion_store().path, str(suggestions))
            self.assertEqual(app._cloud_settings_store().path, str(cloud))
        self.assertTrue(suggestions.is_file())
        self.assertTrue(cloud.is_file())

    def test_path_inspection_failure_rejects_configuration(self):
        with patch.dict(os.environ, {**ENABLED, SUGGESTION: str(self.root / "private.sqlite3")}, clear=True):
            with patch("backend.app.os.stat", side_effect=PermissionError):
                self.assertIsNone(app._suggestion_store())


if __name__ == "__main__":
    unittest.main()

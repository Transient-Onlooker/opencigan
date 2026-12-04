import sqlite3
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import patch

from backend.app import _cached_timetable
from backend.cache import Cache
from backend.history import HistoryStore
from backend.history_recorder import HistoryRecorder


class HistoryRecorderTests(unittest.TestCase):
    def test_cache_serves_fresh_result_while_history_db_is_locked(self):
        with tempfile.TemporaryDirectory() as directory:
            path = str(Path(directory) / "history.sqlite")
            store = HistoryStore(path)
            recorder = HistoryRecorder()
            data = {"records": [], "stale": False, "fetchedAt": datetime.now(timezone.utc).isoformat()}
            cache = Cache()
            school, week = "1:Example", "2026-11-09"
            try:
                with closing(sqlite3.connect(path)) as db, ThreadPoolExecutor(max_workers=1) as pool:
                    db.execute("BEGIN IMMEDIATE")
                    try:
                        with patch.dict("os.environ", {"OPENCIGAN_HISTORY_DB": path}), \
                                patch("backend.app._history_recorder", recorder), \
                                patch("backend.app.fetch_timetable", return_value=data):
                            self.assertEqual(pool.submit(_cached_timetable, school, week, cache).result(timeout=2),
                                             (data, "miss"))
                            self.assertEqual(_cached_timetable(school, week, cache), (data, "hit"))
                    finally:
                        db.rollback()
            finally:
                recorder.close()
            self.assertTrue(store.change_stats(school, week)["observed"])

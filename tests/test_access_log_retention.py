import sqlite3
import tempfile
import unittest
from contextlib import closing
from datetime import date
from pathlib import Path

from backend.access_log_retention import purge


class AccessLogRetentionTests(unittest.TestCase):
    def test_only_expired_rows_are_removed(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "logs.sqlite"
            with closing(sqlite3.connect(path)) as db, db:
                db.execute("CREATE TABLE access_logs (day TEXT)")
                db.executemany("INSERT INTO access_logs VALUES (?)",
                               [("2026-11-27",), ("2026-11-28",), ("2026-12-04",)])
            purge(path, 7, date(2026, 12, 4))
            with closing(sqlite3.connect(path)) as db:
                self.assertEqual(db.execute("SELECT day FROM access_logs ORDER BY day").fetchall(),
                                 [("2026-11-28",), ("2026-12-04",)])

    def test_missing_database_is_not_created(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "missing.sqlite"
            with self.assertRaises(sqlite3.OperationalError):
                purge(path, 7)
            self.assertFalse(path.exists())

    def test_invalid_retention_never_changes_database(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "missing.sqlite"
            with self.assertRaises(ValueError):
                purge(path, 0)
            self.assertFalse(path.exists())

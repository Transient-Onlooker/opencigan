import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import patch

from backend.meal_routes import _neis_lookup
from backend.cache import Cache, CacheBackoffError


class NeisCapacityTests(unittest.TestCase):
    def test_deadline_releases_caller_but_keeps_slot_until_worker_finishes(self):
        release = threading.Event()
        exited = [threading.Event(), threading.Event()]

        try:
            with patch("backend.meal_routes._NEIS_REQUEST_DEADLINE", 0.02):
                for event in exited:
                    def blocked(event=event):
                        try:
                            release.wait(timeout=2)
                        finally:
                            event.set()

                    with self.assertRaisesRegex(TimeoutError, "deadline exceeded"):
                        _neis_lookup(blocked)
                with self.assertRaisesRegex(RuntimeError, "capacity exhausted"):
                    _neis_lookup(lambda: self.fail("must not start"))
        finally:
            release.set()
        for event in exited:
            self.assertTrue(event.wait(timeout=2))

    def test_busy_neis_workers_reject_without_waiting_and_recover(self):
        release = threading.Event()
        entered = threading.Barrier(3)

        def blocked():
            entered.wait(timeout=2)
            self.assertTrue(release.wait(timeout=2))

        with ThreadPoolExecutor(max_workers=2) as pool:
            futures = [pool.submit(_neis_lookup, blocked) for _ in range(2)]
            try:
                entered.wait(timeout=2)
                with self.assertRaisesRegex(RuntimeError, "capacity exhausted"):
                    _neis_lookup(lambda: self.fail("must not start"))
            finally:
                release.set()
            for future in futures:
                future.result(timeout=2)
        self.assertEqual(_neis_lookup(lambda: "ok"), "ok")

    def test_saturated_neis_uses_stale_cache_and_does_not_block_timetable(self):
        cache = Cache(ttl=0, retry_delay=60)
        meal_key = ("meals", "example")
        cache.get(meal_key, lambda: {"meals": [], "stale": False})
        release = threading.Event()
        entered = threading.Barrier(3)

        def blocked():
            entered.wait(timeout=2)
            self.assertTrue(release.wait(timeout=2))

        with ThreadPoolExecutor(max_workers=2) as pool:
            futures = [pool.submit(_neis_lookup, blocked) for _ in range(2)]
            try:
                entered.wait(timeout=2)
                with self.assertLogs("opensigan.cache", level="WARNING"):
                    stale = cache.get(meal_key, lambda: _neis_lookup(lambda: {}))
                    with self.assertRaises(CacheBackoffError):
                        cache.get(("meals", "other"), lambda: _neis_lookup(lambda: {}))
                self.assertTrue(stale["stale"])
                self.assertEqual(cache.get(("timetable", "example"), lambda: {"records": []}), {"records": []})
            finally:
                release.set()
            for future in futures:
                future.result(timeout=2)

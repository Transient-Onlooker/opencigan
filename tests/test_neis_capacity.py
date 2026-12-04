import threading
import unittest
from concurrent.futures import ThreadPoolExecutor

from backend.meal_routes import _neis_lookup


class NeisCapacityTests(unittest.TestCase):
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

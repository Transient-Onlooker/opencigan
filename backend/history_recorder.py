"""Best-effort history observation without waiting for SQLite on the request thread."""

import logging
from queue import Empty, Full, Queue
from threading import Event, Lock, Thread

from backend.history import HistoryStore


class HistoryRecorder:
    def __init__(self, max_pending=16):
        self._jobs = Queue(maxsize=max_pending)
        self._closed = Event()
        self._guard = Lock()
        self._worker = None

    def submit(self, path, school, week, records, **options):
        with self._guard:
            if self._closed.is_set():
                return False
            if self._worker is None:
                worker = Thread(target=self._run, name="history-writer", daemon=True)
                worker.start()
                self._worker = worker
            try:
                self._jobs.put_nowait((path, school, week, records, options))
            except Full:
                self._warn("queue_full")
                return False
            return True

    @staticmethod
    def _warn(reason):
        logging.getLogger("opensigan.history").warning("history observation dropped reason=%s", reason)

    def _run(self):
        store = None
        while not self._closed.is_set() or not self._jobs.empty():
            try:
                path, school, week, records, options = self._jobs.get(timeout=0.1)
            except Empty:
                continue
            try:
                if store is None or store.path != path:
                    store = HistoryStore(path)
                store.observe(school, week, records, **options)
            except Exception:
                self._warn("write_failed")
            finally:
                self._jobs.task_done()

    def close(self):
        with self._guard:
            self._closed.set()
            worker = self._worker
        if worker is not None:
            worker.join(timeout=2)

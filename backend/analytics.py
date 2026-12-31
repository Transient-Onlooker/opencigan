"""Privacy-minimizing first-party usage analytics."""

import hashlib
import hmac
import sqlite3
import threading
import uuid
import logging
from queue import Full, Queue
from contextlib import closing
from datetime import datetime, timedelta, timezone
from pathlib import Path
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

try:
    SEOUL = ZoneInfo("Asia/Seoul")
except ZoneInfoNotFoundError:
    SEOUL = timezone(timedelta(hours=9), name="Asia/Seoul")


def storage_error_kind(error):
    """Classify storage errors without logging paths, SQL, or request data."""
    if isinstance(error, sqlite3.Error):
        code = getattr(error, 'sqlite_errorcode', None)
        primary = code & 0xff if isinstance(code, int) else None
        return {
            sqlite3.SQLITE_BUSY: 'busy', sqlite3.SQLITE_LOCKED: 'locked',
            sqlite3.SQLITE_FULL: 'full', sqlite3.SQLITE_READONLY: 'readonly',
            sqlite3.SQLITE_CANTOPEN: 'unavailable', sqlite3.SQLITE_IOERR: 'io',
            sqlite3.SQLITE_CORRUPT: 'corrupt', sqlite3.SQLITE_NOTADB: 'corrupt',
        }.get(primary, 'other')
    return 'io' if isinstance(error, OSError) else 'other'


class AnalyticsStore:
    def __init__(self, path, secret):
        if len(secret) < 32:
            raise ValueError("analytics secret must contain at least 32 characters")
        self.path = str(path)
        self.secret = secret.encode("utf-8")
        self._memory_uri = None
        self._memory_anchor = None
        self._purge_lock = threading.Lock()
        self._last_purge_day = None
        if self.path == ":memory:":
            self._memory_uri = f"file:opensigan-analytics-{uuid.uuid4().hex}?mode=memory&cache=shared"
            self._memory_anchor = sqlite3.connect(self._memory_uri, uri=True)
        if self.path != ":memory:":
            Path(self.path).parent.mkdir(parents=True, exist_ok=True)
        with closing(self._connect()) as db:
            if self.path != ":memory:":
                db.execute("PRAGMA journal_mode=WAL")
            db.executescript("""
                CREATE TABLE IF NOT EXISTS page_views (
                    id INTEGER PRIMARY KEY, day TEXT NOT NULL,
                    visitor_hash TEXT NOT NULL, session_hash TEXT NOT NULL,
                    page TEXT NOT NULL, occurred_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS api_requests (
                    id INTEGER PRIMARY KEY, day TEXT NOT NULL, route TEXT NOT NULL,
                    method TEXT NOT NULL, status INTEGER NOT NULL,
                    duration_ms REAL NOT NULL, occurred_at TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS page_views_day ON page_views(day);
                CREATE INDEX IF NOT EXISTS api_requests_day ON api_requests(day);
                CREATE TABLE IF NOT EXISTS daily_aggregate (
                    day TEXT PRIMARY KEY, page_views INTEGER NOT NULL DEFAULT 0,
                    api_requests INTEGER NOT NULL DEFAULT 0, api_errors INTEGER NOT NULL DEFAULT 0,
                    duration_sum_ms REAL NOT NULL DEFAULT 0, cache_observed INTEGER NOT NULL DEFAULT 0,
                    cache_hits INTEGER NOT NULL DEFAULT 0, cache_misses INTEGER NOT NULL DEFAULT 0,
                    cache_stale INTEGER NOT NULL DEFAULT 0
                );
                CREATE TABLE IF NOT EXISTS analytics_metadata (key TEXT PRIMARY KEY, value TEXT NOT NULL);
            """)
            columns = {row["name"] for row in db.execute("PRAGMA table_info(api_requests)")}
            for name in ("cache_status", "failure_kind"):
                if name not in columns:
                    db.execute(f"ALTER TABLE api_requests ADD COLUMN {name} TEXT")
            self._backfill_aggregate(db)
            self._purge_if_due(db, self._now()[0])
            db.commit()

    def _connect(self):
        db = sqlite3.connect(self._memory_uri, uri=True, timeout=1.0) if self._memory_uri else sqlite3.connect(self.path, timeout=1.0)
        db.row_factory = sqlite3.Row
        return db

    def close(self):
        if self._memory_anchor is not None:
            self._memory_anchor.close()
            self._memory_anchor = None

    def _hash(self, value):
        return hmac.new(self.secret, value.encode("utf-8"), hashlib.sha256).hexdigest()

    @staticmethod
    def _now():
        now = datetime.now(SEOUL)
        return now.date().isoformat(), now.isoformat()

    @staticmethod
    def _valid_uuid4(value):
        try:
            parsed = uuid.UUID(value)
        except (AttributeError, TypeError, ValueError):
            return False
        return parsed.version == 4 and str(parsed) == value

    def record_pageview(self, visitor_id, session_id, page):
        if not self._valid_uuid4(visitor_id):
            raise ValueError("visitor id is invalid")
        if not self._valid_uuid4(session_id):
            raise ValueError("session id is invalid")
        if page not in ("/", "/timetable", "/meals"):
            raise ValueError("page is invalid")
        day, occurred_at = self._now()
        with closing(self._connect()) as db:
            self._purge_if_due(db, day)
            db.execute("INSERT INTO page_views(day, visitor_hash, session_hash, page, occurred_at) VALUES (?, ?, ?, ?, ?)",
                       (day, self._hash(visitor_id), self._hash(session_id), page, occurred_at))
            db.execute("INSERT INTO daily_aggregate(day, page_views) VALUES (?, 1) "
                       "ON CONFLICT(day) DO UPDATE SET page_views=page_views+1", (day,))
            db.commit()

    def record_api(self, route, method, status, duration_ms, cache_status=None, failure_kind=None):
        if cache_status not in (None, "hit", "miss", "stale"):
            cache_status = None
        if failure_kind not in (None, "upstream_unavailable", "service_overloaded"):
            failure_kind = None
        day, occurred_at = self._now()
        with closing(self._connect()) as db:
            self._purge_if_due(db, day)
            db.execute("INSERT INTO api_requests(day, route, method, status, duration_ms, occurred_at, cache_status, failure_kind) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                       (day, route, method, status, max(0, duration_ms), occurred_at, cache_status, failure_kind))
            db.execute("""INSERT INTO daily_aggregate(day, api_requests, api_errors, duration_sum_ms,
                       cache_observed, cache_hits, cache_misses, cache_stale) VALUES (?, 1, ?, ?, ?, ?, ?, ?)
                       ON CONFLICT(day) DO UPDATE SET api_requests=api_requests+1,
                       api_errors=api_errors+excluded.api_errors, duration_sum_ms=duration_sum_ms+excluded.duration_sum_ms,
                       cache_observed=cache_observed+excluded.cache_observed, cache_hits=cache_hits+excluded.cache_hits,
                       cache_misses=cache_misses+excluded.cache_misses, cache_stale=cache_stale+excluded.cache_stale""",
                       (day, int(status >= 400), max(0, duration_ms), int(cache_status is not None),
                        int(cache_status == 'hit'), int(cache_status == 'miss'), int(cache_status == 'stale')))
            db.commit()

    @staticmethod
    def _backfill_aggregate(db):
        """Reconcile retained events after upgrades or a temporary rollback."""
        db.execute('BEGIN IMMEDIATE')
        try:
            db.execute("""INSERT OR REPLACE INTO daily_aggregate(day, page_views, api_requests, api_errors,
                    duration_sum_ms, cache_observed, cache_hits, cache_misses, cache_stale)
                    SELECT day, SUM(page_views), SUM(api_requests), SUM(api_errors), SUM(duration_sum_ms),
                           SUM(cache_observed), SUM(cache_hits), SUM(cache_misses), SUM(cache_stale)
                    FROM (
                        SELECT day, COUNT(*) page_views, 0 api_requests, 0 api_errors, 0 duration_sum_ms,
                               0 cache_observed, 0 cache_hits, 0 cache_misses, 0 cache_stale
                        FROM page_views GROUP BY day
                        UNION ALL
                        SELECT day, 0, COUNT(*), SUM(status >= 400), SUM(duration_ms),
                               SUM(cache_status IS NOT NULL), COALESCE(SUM(cache_status = 'hit'), 0),
                               COALESCE(SUM(cache_status = 'miss'), 0), COALESCE(SUM(cache_status = 'stale'), 0)
                        FROM api_requests GROUP BY day
                    ) GROUP BY day""")
            db.execute("INSERT OR IGNORE INTO analytics_metadata(key,value) VALUES ('daily_aggregate_v1','done')")
            db.commit()
        except BaseException:
            db.rollback()
            raise

    def archive(self, before=None, limit=90):
        if isinstance(limit, bool) or not isinstance(limit, int) or not 1 <= limit <= 365:
            raise ValueError('invalid archive limit')
        if before is not None and (not isinstance(before, str) or datetime.fromisoformat(before).date().isoformat() != before):
            raise ValueError('invalid archive cursor')
        with closing(self._connect()) as db:
            rows = db.execute('SELECT * FROM daily_aggregate WHERE (? IS NULL OR day < ?) ORDER BY day DESC LIMIT ?',
                              (before, before, limit + 1)).fetchall()
        items = [dict(row) for row in rows[:limit]]
        for item in items:
            item['average_ms'] = round(item['duration_sum_ms'] / item['api_requests'], 2) if item['api_requests'] else 0
        return {'items': items, 'next_before': items[-1]['day'] if len(rows) > limit and items else None}

    def _purge_if_due(self, db, today):
        with self._purge_lock:
            if self._last_purge_day == today:
                return
            cutoff = (datetime.fromisoformat(today).date() - timedelta(days=89)).isoformat()
            db.execute("DELETE FROM page_views WHERE day < ?", (cutoff,))
            db.execute("DELETE FROM api_requests WHERE day < ?", (cutoff,))
            db.commit()
            self._last_purge_day = today

    def summary(self, days=30):
        if not isinstance(days, int) or isinstance(days, bool) or not 1 <= days <= 90:
            raise ValueError("days must be between 1 and 90")
        today, now_text = self._now()
        start = (datetime.fromisoformat(today).date() - timedelta(days=days - 1)).isoformat()
        hourly_start = (datetime.fromisoformat(now_text) - timedelta(hours=24)).isoformat()
        period_start = f"{start}T00:00:00+09:00"
        with closing(self._connect()) as db:
            self._purge_if_due(db, today)
            db.commit()
            visitors = db.execute("SELECT COUNT(DISTINCT visitor_hash) FROM page_views WHERE day >= ?", (start,)).fetchone()[0]
            sessions = db.execute("SELECT COUNT(DISTINCT session_hash) FROM page_views WHERE day >= ?", (start,)).fetchone()[0]
            views = db.execute("SELECT COUNT(*) FROM page_views WHERE day >= ?", (start,)).fetchone()[0]
            api = db.execute("SELECT COUNT(*), SUM(CASE WHEN status >= 400 THEN 1 ELSE 0 END), AVG(duration_ms) FROM api_requests WHERE day >= ?", (start,)).fetchone()
            daily = db.execute("""SELECT d.day,
                (SELECT COUNT(DISTINCT visitor_hash) FROM page_views p WHERE p.day=d.day) visitors,
                (SELECT COUNT(DISTINCT session_hash) FROM page_views p WHERE p.day=d.day) sessions,
                (SELECT COUNT(*) FROM page_views p WHERE p.day=d.day) page_views,
                (SELECT COUNT(*) FROM api_requests a WHERE a.day=d.day) api_requests
                FROM (SELECT day FROM page_views WHERE day >= ? UNION SELECT day FROM api_requests WHERE day >= ?) d
                ORDER BY d.day""", (start, start)).fetchall()
            routes = db.execute("""SELECT route, COUNT(*) requests,
                SUM(CASE WHEN status >= 400 THEN 1 ELSE 0 END) errors,
                ROUND(AVG(duration_ms), 2) avg_ms,
                SUM(CASE WHEN failure_kind = 'upstream_unavailable' THEN 1 ELSE 0 END) data_failures,
                SUM(CASE WHEN failure_kind = 'service_overloaded' THEN 1 ELSE 0 END) overload_errors,
                SUM(CASE WHEN status >= 500 AND failure_kind IS NULL THEN 1 ELSE 0 END) unclassified_server_errors,
                SUM(CASE WHEN occurred_at >= ? AND occurred_at <= ? AND cache_status IS NOT NULL THEN 1 ELSE 0 END) cache_observed,
                SUM(CASE WHEN occurred_at >= ? AND occurred_at <= ? AND cache_status = 'hit' THEN 1 ELSE 0 END) cache_hits,
                SUM(CASE WHEN occurred_at >= ? AND occurred_at <= ? AND cache_status = 'miss' THEN 1 ELSE 0 END) cache_misses,
                SUM(CASE WHEN occurred_at >= ? AND occurred_at <= ? AND cache_status = 'stale' THEN 1 ELSE 0 END) stale_responses
                FROM api_requests WHERE day >= ? GROUP BY route ORDER BY requests DESC""", (period_start, now_text, period_start, now_text, period_start, now_text, period_start, now_text, start)).fetchall()
            cache = db.execute("SELECT cache_status, COUNT(*) count FROM api_requests WHERE day >= ? AND occurred_at >= ? AND occurred_at <= ? AND route = '/api/v1/timetable' AND cache_status IS NOT NULL GROUP BY cache_status", (start, period_start, now_text)).fetchall()
            cache_observed = sum(row["count"] for row in cache)
            failures = db.execute("SELECT failure_kind, COUNT(*) count FROM api_requests WHERE day >= ? AND failure_kind IS NOT NULL GROUP BY failure_kind", (start,)).fetchall()
            hourly = db.execute("""SELECT substr(occurred_at, 1, 13) || ':00:00+09:00' hour,
                COUNT(*) requests,
                SUM(CASE WHEN status >= 400 THEN 1 ELSE 0 END) errors,
                SUM(CASE WHEN failure_kind = 'upstream_unavailable' THEN 1 ELSE 0 END) upstream_errors,
                SUM(CASE WHEN failure_kind = 'service_overloaded' THEN 1 ELSE 0 END) overload_errors,
                SUM(CASE WHEN route = '/api/v1/timetable' AND cache_status = 'hit' THEN 1 ELSE 0 END) cache_hits,
                SUM(CASE WHEN route = '/api/v1/timetable' AND cache_status = 'miss' THEN 1 ELSE 0 END) cache_misses,
                SUM(CASE WHEN route = '/api/v1/timetable' AND cache_status = 'stale' THEN 1 ELSE 0 END) stale_responses
                FROM api_requests WHERE day >= ? AND occurred_at >= ? AND occurred_at <= ?
                GROUP BY substr(occurred_at, 1, 13) ORDER BY hour""",
                (hourly_start[:10], hourly_start, now_text)).fetchall()
            cache_hourly = db.execute("""SELECT substr(occurred_at, 1, 13) || ':00:00+09:00' hour,
                SUM(CASE WHEN route = '/api/v1/timetable' AND cache_status IS NOT NULL THEN 1 ELSE 0 END) cache_observed,
                SUM(CASE WHEN route = '/api/v1/timetable' AND cache_status = 'hit' THEN 1 ELSE 0 END) cache_hits,
                SUM(CASE WHEN route = '/api/v1/timetable' AND cache_status = 'miss' THEN 1 ELSE 0 END) cache_misses,
                SUM(CASE WHEN route = '/api/v1/timetable' AND cache_status = 'stale' THEN 1 ELSE 0 END) stale_responses
                FROM api_requests WHERE day >= ? AND occurred_at >= ? AND occurred_at <= ?
                GROUP BY substr(occurred_at, 1, 13) ORDER BY hour""", (start, period_start, now_text)).fetchall()
        count = api[0] or 0
        errors = api[1] or 0
        return {
            "periodDays": days,
            "visitors": visitors,
            "sessions": sessions,
            "pageViews": views,
            "apiRequests": count,
            "apiErrors": errors,
            "apiErrorRate": round(errors / count, 4) if count else 0,
            "apiAverageMs": round(api[2], 2) if api[2] is not None else 0,
            "daily": [dict(row) for row in daily],
            "routes": [dict(row) for row in routes],
            "cacheStatuses": {row["cache_status"]: row["count"] for row in cache},
            "cacheObserved": cache_observed,
            "failureKinds": {row["failure_kind"]: row["count"] for row in failures},
            "apiHourly": [dict(row) for row in hourly],
            "cacheHourly": [dict(row) for row in cache_hourly],
        }


class ApiRecorder:
    """Bound telemetry work so disk contention cannot hold up timetable responses."""

    def __init__(self, store_factory, capacity=1024):
        self.queue = Queue(maxsize=capacity)
        self.store_factory = store_factory
        self.dropped = 0
        self._start_lock = threading.Lock()
        self._worker = None

    def submit(self, *event):
        with self._start_lock:
            if self._worker is None:
                self._worker = threading.Thread(target=self._run, name="analytics-writer", daemon=True)
                self._worker.start()
        try:
            self.queue.put_nowait(event)
        except Full:
            self.dropped += 1

    def _run(self):
        while True:
            event = self.queue.get()
            try:
                store = self.store_factory()
                if store is not None:
                    store.record_api(*event)
            except Exception as error:
                self.dropped += 1
                logging.getLogger("opensigan").warning("analytics event could not be stored: %s", storage_error_kind(error))
            finally:
                self.queue.task_done()

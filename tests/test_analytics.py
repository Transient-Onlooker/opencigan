import json
import unittest
import io
import sqlite3
import threading
import time
import tempfile
from pathlib import Path
from contextlib import closing
from http.client import HTTPConnection
from http.server import ThreadingHTTPServer
from unittest.mock import Mock, patch

from backend.analytics import AnalyticsStore, ApiRecorder, storage_error_kind
from backend.analytics_routes import record_pageview
from backend.app import Handler, dispatch_request, _read_request_body, _rate_clients
from backend.cache import Cache


class AnalyticsTests(unittest.TestCase):
    def test_aggregate_failure_rolls_back_raw_event_and_allows_recovery(self):
        with tempfile.TemporaryDirectory() as directory:
            store = AnalyticsStore(Path(directory) / 'analytics.sqlite', 'x' * 40)
            self.addCleanup(store.close)
            visitor = '11111111-1111-4111-8111-111111111111'
            session = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
            for table, write in (
                ('page_views', lambda: store.record_pageview(visitor, session, '/')),
                ('api_requests', lambda: store.record_api('/api/v1/timetable', 'GET', 200, 20, 'hit')),
            ):
                with self.subTest(table=table):
                    with closing(store._connect()) as db:
                        db.execute("CREATE TRIGGER reject_aggregate BEFORE INSERT ON daily_aggregate "
                                   "BEGIN SELECT RAISE(ABORT, 'synthetic failure'); END")
                        db.commit()
                    with self.assertRaises(sqlite3.IntegrityError):
                        write()
                    with closing(store._connect()) as db:
                        self.assertEqual(db.execute('SELECT COUNT(*) FROM ' + table).fetchone()[0], 0)
                        self.assertEqual(db.execute('SELECT COUNT(*) FROM daily_aggregate').fetchone()[0], 0)
                        db.execute('DROP TRIGGER reject_aggregate')
                        db.commit()
                    write()
                    with closing(store._connect()) as db:
                        self.assertEqual(db.execute('SELECT COUNT(*) FROM ' + table).fetchone()[0], 1)
                        column = 'page_views' if table == 'page_views' else 'api_requests'
                        self.assertEqual(db.execute('SELECT ' + column + ' FROM daily_aggregate').fetchone()[0], 1)
                        db.execute('DELETE FROM ' + table)
                        db.execute('DELETE FROM daily_aggregate')
                        db.commit()

    def test_pageview_lock_timeout_is_bounded_and_does_not_partially_count(self):
        with tempfile.TemporaryDirectory() as directory:
            store = AnalyticsStore(Path(directory) / 'analytics.sqlite', 'x' * 40)
            args = ('11111111-1111-4111-8111-111111111111', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '/')
            with closing(store._connect()) as lock:
                lock.execute('BEGIN IMMEDIATE')
                started = time.monotonic()
                with self.assertRaises(sqlite3.OperationalError) as raised:
                    store.record_pageview(*args)
                elapsed = time.monotonic() - started
                self.assertEqual(storage_error_kind(raised.exception), 'busy')
                self.assertGreaterEqual(elapsed, 0.8)
                self.assertLess(elapsed, 3)
                lock.rollback()
            with closing(store._connect()) as db:
                self.assertEqual(db.execute('SELECT COUNT(*) FROM page_views').fetchone()[0], 0)
                self.assertEqual(db.execute('SELECT COALESCE(SUM(page_views), 0) FROM daily_aggregate').fetchone()[0], 0)
            store.record_pageview(*args)
            self.assertEqual(store.archive()['items'][0]['page_views'], 1)
            store.close()

    def test_storage_error_kind_never_contains_error_message(self):
        self.assertEqual(storage_error_kind(OSError('private path or token')), 'io')
        self.assertEqual(storage_error_kind(sqlite3.OperationalError('private path or token')), 'other')

    def test_pageview_storage_failure_reports_classification_without_request_data(self):
        store = Mock()
        store.record_pageview.side_effect = OSError('secret filesystem path')
        payload = json.dumps({'visitorId': 'private-id', 'sessionId': 'private-session', 'page': '/'}).encode()
        with self.assertLogs('opensigan', level='WARNING') as captured:
            status, _, body = record_pageview('POST', payload, None, {}, lambda: store, lambda _: None)
        self.assertEqual(status, 503)
        self.assertEqual(json.loads(body)['code'], 'analytics_unavailable')
        self.assertIn('analytics pageview could not be stored: io', captured.output[0])
        for secret in ('secret filesystem path', 'private-id', 'private-session'):
            self.assertNotIn(secret, ' '.join(captured.output))

    def test_pageview_waits_for_short_file_database_write_contention(self):
        with tempfile.TemporaryDirectory() as directory:
            store = AnalyticsStore(Path(directory) / 'analytics.sqlite', 'x' * 40)
            errors = []
            with closing(store._connect()) as lock:
                lock.execute('BEGIN IMMEDIATE')
                started = threading.Event()
                def write():
                    started.set()
                    try:
                        store.record_pageview('11111111-1111-4111-8111-111111111111', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '/')
                    except Exception as error:
                        errors.append(error)
                worker = threading.Thread(target=write)
                worker.start()
                self.assertTrue(started.wait(1))
                time.sleep(0.15)
                lock.rollback()
                worker.join(2)
            self.assertFalse(worker.is_alive())
            self.assertEqual(errors, [])
            self.assertEqual(store.archive()['items'][0]['page_views'], 1)
            store.close()

    def test_concurrent_pageview_and_api_writes_match_daily_aggregate(self):
        with tempfile.TemporaryDirectory() as directory:
            store = AnalyticsStore(Path(directory) / 'analytics.sqlite', 'x' * 40)
            self.addCleanup(store.close)
            barrier = threading.Barrier(8)
            errors = []

            def write(index):
                try:
                    barrier.wait(timeout=3)
                    for _ in range(5):
                        if index % 2:
                            store.record_api('/api/v1/timetable', 'GET', 200, 20, 'hit')
                        else:
                            store.record_pageview('11111111-1111-4111-8111-111111111111',
                                                  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '/')
                except Exception as error:
                    errors.append(error)

            workers = [threading.Thread(target=write, args=(index,)) for index in range(8)]
            for worker in workers:
                worker.start()
            for worker in workers:
                worker.join(10)
            self.assertFalse(any(worker.is_alive() for worker in workers))
            self.assertEqual(errors, [])
            with closing(store._connect()) as db:
                pages = db.execute('SELECT COUNT(*) FROM page_views').fetchone()[0]
                requests = db.execute('SELECT COUNT(*) FROM api_requests').fetchone()[0]
            aggregate = store.archive()['items'][0]
            self.assertEqual((pages, requests), (20, 20))
            self.assertEqual((aggregate['page_views'], aggregate['api_requests']), (pages, requests))

    def store(self):
        store = AnalyticsStore(":memory:", "x" * 40)
        self.addCleanup(store.close)
        return store

    def test_daily_archive_survives_raw_retention_without_identifiers(self):
        store = self.store()
        with patch.object(store, '_now', return_value=('2026-01-01', '2026-01-01T10:00:00+09:00')):
            store.record_pageview('11111111-1111-4111-8111-111111111111', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', '/')
            store.record_api('/api/v1/timetable', 'GET', 200, 20, 'hit')
            store.record_api('/api/v1/meals', 'GET', 503, 30, 'stale')
        with patch.object(store, '_now', return_value=('2026-12-01', '2026-12-01T10:00:00+09:00')):
            store.summary()
        item = store.archive()['items'][0]
        self.assertEqual((item['page_views'], item['api_requests'], item['api_errors']), (1, 2, 1))
        self.assertEqual((item['cache_observed'], item['cache_hits'], item['cache_stale'], item['average_ms']), (2, 1, 1, 25))
        self.assertFalse({'visitor_hash', 'session_hash', 'client_ip', 'school_id'} & set(item))
        with closing(store._connect()) as db:
            self.assertEqual(db.execute('SELECT COUNT(*) FROM api_requests').fetchone()[0], 0)

    def test_archive_backfills_existing_rows_only_once(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'analytics.sqlite'
            store = AnalyticsStore(path, 'x' * 40)
            store.record_api('/api/v1/timetable', 'GET', 200, 12, 'miss')
            with closing(store._connect()) as db:
                db.execute('DELETE FROM daily_aggregate')
                db.execute("DELETE FROM analytics_metadata WHERE key='daily_aggregate_v1'")
                db.commit()
            store.close()
            reopened = AnalyticsStore(path, 'x' * 40)
            self.assertEqual(reopened.archive()['items'][0]['api_requests'], 1)
            day, now = reopened._now()
            with closing(reopened._connect()) as db:
                db.execute('INSERT INTO api_requests(day, route, method, status, duration_ms, occurred_at) VALUES (?, ?, ?, ?, ?, ?)',
                           (day, '/api/v1/meals', 'GET', 200, 8, now))
                db.commit()
            reopened.close()
            again = AnalyticsStore(path, 'x' * 40)
            self.assertEqual(again.archive()['items'][0]['api_requests'], 2)
            again.close()

    def test_archive_api_requires_admin_and_validates_pagination(self):
        store = self.store()
        store.record_api('/api/v1/timetable', 'GET', 200, 15, 'hit')
        with patch.dict('os.environ', {'OPENCIGAN_ADMIN_TOKEN': 'test-secret'}), \
             patch('backend.app._analytics_store', return_value=store):
            self.assertEqual(dispatch_request('GET', '/api/v1/admin/analytics', 'archive=1')[0], 401)
            auth = {'Authorization': 'Bearer test-secret'}
            status, _, body = dispatch_request('GET', '/api/v1/admin/analytics', 'archive=1&limit=10', request_headers=auth)
            self.assertEqual(status, 200)
            self.assertEqual(json.loads(body)['items'][0]['cache_hits'], 1)
            self.assertEqual(dispatch_request('GET', '/api/v1/admin/analytics', 'archive=1&limit=999', request_headers=auth)[0], 400)

    def test_archive_pages_days_without_overlap(self):
        store = self.store()
        for day in ('2026-11-01', '2026-11-02', '2026-11-03'):
            with patch.object(store, '_now', return_value=(day, day + 'T10:00:00+09:00')):
                store.record_api('/api/v1/timetable', 'GET', 200, 10, None)
        first = store.archive(limit=2)
        second = store.archive(before=first['next_before'], limit=2)
        self.assertEqual([item['day'] for item in first['items'] + second['items']], ['2026-11-03', '2026-11-02', '2026-11-01'])
        self.assertIsNone(second['next_before'])

    def test_aggregates_anonymous_visitors_sessions_and_api_metrics(self):
        store = self.store()
        store.record_pageview("11111111-1111-4111-8111-111111111111", "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "/timetable")
        store.record_pageview("11111111-1111-4111-8111-111111111111", "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", "/meals")
        store.record_pageview("22222222-2222-4222-8222-222222222222", "cccccccc-cccc-4ccc-8ccc-cccccccccccc", "/")
        store.record_api("/api/v1/timetable", "GET", 200, 12.5)
        store.record_api("/api/v1/meals", "GET", 503, 30)
        result = store.summary(30)
        self.assertEqual((result["visitors"], result["sessions"], result["pageViews"]), (2, 3, 3))
        self.assertEqual((result["apiRequests"], result["apiErrors"]), (2, 1))
        self.assertEqual(result["apiErrorRate"], 0.5)
        self.assertEqual(len(result["routes"]), 2)

    def test_existing_database_is_migrated_and_new_metrics_are_bounded(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "analytics.sqlite"
            with closing(sqlite3.connect(path)) as db:
                db.execute("CREATE TABLE api_requests (id INTEGER PRIMARY KEY, day TEXT NOT NULL, route TEXT NOT NULL, method TEXT NOT NULL, status INTEGER NOT NULL, duration_ms REAL NOT NULL, occurred_at TEXT NOT NULL)")
                db.execute("INSERT INTO api_requests(day, route, method, status, duration_ms, occurred_at) VALUES (?, ?, ?, ?, ?, ?)", (AnalyticsStore._now()[0], "/api/v1/timetable", "GET", 200, 1, "old"))
                db.commit()
            store = AnalyticsStore(path, "x" * 40)
            try:
                store.record_api("/api/v1/timetable", "GET", 200, 1, "hit")
                store.record_api("/api/v1/timetable", "GET", 200, 1, "stale")
                store.record_api("/api/v1/meals", "GET", 503, 1, None, "upstream_unavailable")
                store.record_api("/api/v1/meals", "GET", 503, 1, "unexpected", "unexpected")
                result = store.summary(30)
                self.assertEqual(result["apiRequests"], 5)
                self.assertEqual(result["cacheStatuses"], {"hit": 1, "stale": 1})
                self.assertEqual(result["cacheObserved"], 2)
                self.assertEqual(result["failureKinds"], {"upstream_unavailable": 1})
            finally:
                store.close()

    def test_hourly_diagnostics_distinguish_cache_and_failures_in_last_24_hours(self):
        store = self.store()
        events = [
            ("2026-11-17T10:00:00+09:00", 503, None, "upstream_unavailable"),
            ("2026-11-17T13:15:00+09:00", 200, "hit", None),
            ("2026-11-17T13:30:00+09:00", 200, "stale", None),
            ("2026-11-17T13:45:00+09:00", 200, "miss", None),
            ("2026-11-18T11:00:00+09:00", 503, None, "service_overloaded"),
            ("2026-11-18T11:30:00+09:00", 503, None, "upstream_unavailable"),
        ]
        for when, status, cache_status, failure_kind in events:
            with patch.object(store, "_now", return_value=(when[:10], when)):
                store.record_api("/api/v1/timetable", "GET", status, 1, cache_status, failure_kind)
        with patch.object(store, "_now", return_value=("2026-11-18", "2026-11-18T12:00:00+09:00")):
            summary = store.summary(30)
            hourly = summary["apiHourly"]
            cache_hourly = summary["cacheHourly"]
        self.assertEqual(hourly, [
            {"hour": "2026-11-17T13:00:00+09:00", "requests": 3, "errors": 0, "upstream_errors": 0,
             "overload_errors": 0, "cache_hits": 1, "cache_misses": 1, "stale_responses": 1},
            {"hour": "2026-11-18T11:00:00+09:00", "requests": 2, "errors": 2, "upstream_errors": 1,
             "overload_errors": 1, "cache_hits": 0, "cache_misses": 0, "stale_responses": 0},
        ])
        self.assertEqual(cache_hourly, [
            {"hour": "2026-11-17T10:00:00+09:00", "cache_observed": 0, "cache_hits": 0, "cache_misses": 0, "stale_responses": 0},
            {"hour": "2026-11-17T13:00:00+09:00", "cache_observed": 3, "cache_hits": 1, "cache_misses": 1, "stale_responses": 1},
            {"hour": "2026-11-18T11:00:00+09:00", "cache_observed": 0, "cache_hits": 0, "cache_misses": 0, "stale_responses": 0},
        ])

    def test_request_metadata_is_forwarded_to_analytics(self):
        response = (503, {"Content-Type": "application/json; charset=utf-8"}, b'{"code":"service_overloaded"}')
        with patch("backend.app._dispatch_request", return_value=response), patch("backend.app._api_recorder") as recorder, patch.dict("os.environ", {"OPENCIGAN_ANALYTICS_DB": "enabled"}):
            dispatch_request("GET", "/api/v1/timetable", "")
            self.assertEqual(recorder.submit.call_args.args[:3], ("/api/v1/timetable", "GET", 503))
            self.assertEqual(recorder.submit.call_args.args[4:], (None, "service_overloaded"))

    def test_stale_fallback_from_other_cached_route_is_recorded(self):
        response = (200, {"Content-Type": "application/json; charset=utf-8"}, b'{"schools":[],"stale":true}')
        with patch("backend.app._dispatch_request", return_value=response), patch("backend.app._api_recorder") as recorder, patch.dict("os.environ", {"OPENCIGAN_ANALYTICS_DB": "enabled"}):
            dispatch_request("GET", "/api/v1/neis/schools", "q=example")
            self.assertEqual(recorder.submit.call_args.args[:3], ("/api/v1/neis/schools", "GET", 200))
            self.assertEqual(recorder.submit.call_args.args[4:], ("stale", None))

    def test_route_diagnostics_distinguish_overload_and_unclassified_errors(self):
        store = self.store()
        store.record_api("/api/v1/timetable", "GET", 503, 10, None, "upstream_unavailable")
        store.record_api("/api/v1/timetable", "GET", 503, 20, None, "service_overloaded")
        store.record_api("/api/v1/timetable", "GET", 500, 30)
        store.record_api("/api/v1/timetable", "GET", 400, 40, "hit")
        store.record_api("/api/v1/meals", "GET", 200, 10, "stale")
        store.record_api("/api/v1/meals", "GET", 200, 20, "miss")
        store.record_api("/api/v1/schools", "GET", 200, 5)
        routes = {row["route"]: row for row in store.summary()["routes"]}
        summary = store.summary()
        self.assertEqual(summary["cacheObserved"], 1)
        self.assertEqual(summary["cacheStatuses"], {"hit": 1})
        self.assertEqual(sum(row["cache_observed"] for row in summary["cacheHourly"]), 1)
        self.assertEqual(sum(row["stale_responses"] for row in summary["cacheHourly"]), 0)
        self.assertEqual(sum(row["stale_responses"] for row in summary["apiHourly"]), 0)
        self.assertEqual(routes["/api/v1/timetable"], {
            "route": "/api/v1/timetable", "requests": 4, "errors": 4, "avg_ms": 25.0,
            "data_failures": 1, "overload_errors": 1, "unclassified_server_errors": 1,
            "cache_observed": 1, "cache_hits": 1, "cache_misses": 0, "stale_responses": 0,
        })
        self.assertEqual(routes["/api/v1/meals"]["data_failures"], 0)
        self.assertEqual((routes["/api/v1/meals"]["cache_hits"], routes["/api/v1/meals"]["cache_misses"], routes["/api/v1/meals"]["stale_responses"]), (0, 1, 1))
        self.assertEqual(routes["/api/v1/schools"]["cache_observed"], 0)

    def test_cache_summary_reports_zero_observations_without_inventing_outcomes(self):
        store = self.store()
        store.record_api("/api/v1/status", "GET", 200, 1)
        result = store.summary(7)
        self.assertEqual(result["cacheObserved"], 0)
        self.assertEqual(result["cacheStatuses"], {})
        self.assertEqual(result["cacheHourly"][0]["cache_observed"], 0)

    def test_cache_summary_routes_and_hourly_share_the_selected_period(self):
        store = self.store()
        events = [
            ("2026-11-10T12:00:00+09:00", "hit"),
            ("2026-11-17T12:00:00+09:00", "miss"),
            ("2026-11-18T11:00:00+09:00", "stale"),
            ("2026-11-18T13:00:00+09:00", "hit"),  # Future timestamps must not skew route cache counts.
        ]
        for when, status in events:
            with patch.object(store, "_now", return_value=(when[:10], when)):
                store.record_api("/api/v1/timetable", "GET", 200, 1, status)
        with patch.object(store, "_now", return_value=("2026-11-18", "2026-11-18T12:00:00+09:00")):
            result = store.summary(2)

        self.assertEqual(result["cacheObserved"], 2)
        self.assertEqual(result["cacheStatuses"], {"miss": 1, "stale": 1})
        self.assertEqual(sum(hour["cache_observed"] for hour in result["cacheHourly"]), 2)
        self.assertEqual(result["routes"][0]["cache_observed"], 2)

    def test_pageview_endpoint_and_admin_authentication(self):
        store = self.store()
        payload = json.dumps({
            "visitorId": "11111111-1111-4111-8111-111111111111",
            "sessionId": "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
            "page": "/",
        }).encode()
        with patch("backend.app._analytics_store", return_value=store), patch.dict(
            "os.environ", {"OPENCIGAN_ADMIN_TOKEN": "admin-secret"}
        ):
            status, _, body = dispatch_request("POST", "/api/v1/analytics/pageview", "", request_body=payload)
            self.assertEqual(status, 202)
            self.assertTrue(json.loads(body)["accepted"])
            unauthorized, _, _ = dispatch_request("GET", "/api/v1/admin/analytics", "")
            self.assertEqual(unauthorized, 401)
            authorized, _, body = dispatch_request(
                "GET", "/api/v1/admin/analytics", "days=30",
                request_headers={"Authorization": "Bearer admin-secret"},
            )
            self.assertEqual(authorized, 200)
            self.assertEqual(json.loads(body)["visitors"], 1)
            self.assertIn("refreshObservations", json.loads(body))
            observed_cache = Cache()
            observed_cache.get(("timetable", "private-school"), lambda: {"records": []})
            observed_cache.wait_observations["timetable"] = {"waitMs": 321, "observedAt": "2026-11-25T00:00:00+00:00"}
            status, _, body = dispatch_request(
                "GET", "/api/v1/admin/analytics", "days=30", cache_instance=observed_cache,
                request_headers={"Authorization": "Bearer admin-secret"},
            )
            self.assertEqual(status, 200)
            self.assertEqual(json.loads(body)["refreshObservations"]["timetable"]["result"], "success")
            self.assertGreaterEqual(json.loads(body)["refreshObservations"]["timetable"]["durationMs"], 0)
            self.assertEqual(json.loads(body)["cacheWaitObservations"]["timetable"]["waitMs"], 321)
            self.assertNotIn(b"private-school", body)

    def test_invalid_pageview_and_invalid_period_are_rejected(self):
        store = self.store()
        with patch("backend.app._analytics_store", return_value=store), patch.dict(
            "os.environ", {"OPENCIGAN_ADMIN_TOKEN": "admin-secret"}
        ):
            status, _, _ = dispatch_request("POST", "/api/v1/analytics/pageview", "", request_body=b"{}")
            self.assertEqual(status, 400)
            status, _, _ = dispatch_request(
                "GET", "/api/v1/admin/analytics", "days=365",
                request_headers={"Authorization": "Bearer admin-secret"},
            )
            self.assertEqual(status, 400)

    def test_retention_removes_old_rows_and_never_stores_raw_ids(self):
        store = self.store()
        visitor = "11111111-1111-4111-8111-111111111111"
        session = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
        with patch.object(store, "_now", return_value=("2026-08-01", "2026-08-01T00:00:00+09:00")):
            store.record_pageview(visitor, session, "/")
            store.record_api("/api/v1/timetable", "GET", 200, 1)
        with patch.object(store, "_now", return_value=("2026-11-14", "2026-11-14T00:00:00+09:00")):
            store.record_pageview(visitor, session, "/meals")
            self.assertEqual(store.summary(90)["pageViews"], 1)
        with closing(store._connect()) as db:
            self.assertEqual(db.execute("SELECT COUNT(*) FROM api_requests").fetchone()[0], 0)
            row = db.execute("SELECT visitor_hash, session_hash FROM page_views").fetchone()
            self.assertNotIn(visitor, tuple(row))
            self.assertNotIn(session, tuple(row))

    def test_writer_queue_is_bounded_and_does_not_wait_for_disk(self):
        entered, release = threading.Event(), threading.Event()

        class SlowStore:
            def record_api(self, *args):
                entered.set()
                release.wait(2)

        recorder = ApiRecorder(lambda: SlowStore(), capacity=1)
        try:
            recorder.submit("/api/v1/timetable", "GET", 200, 1)
            self.assertTrue(entered.wait(1))
            recorder.submit("/api/v1/timetable", "GET", 200, 1)
            recorder.submit("/api/v1/timetable", "GET", 200, 1)
            self.assertEqual(recorder.dropped, 1)
        finally:
            release.set()
            recorder.queue.join()

    def test_body_limit_rejects_without_reading_and_storage_errors_are_isolated(self):
        stream = io.BytesIO(b"abc")
        self.assertGreater(len(_read_request_body(stream, "1000000000")), 4096)
        self.assertEqual(stream.tell(), 0)
        with patch("backend.app._analytics_store", side_effect=sqlite3.OperationalError("locked")):
            self.assertEqual(dispatch_request("POST", "/api/v1/analytics/pageview", "", request_body=b"{}")[0], 503)
            self.assertEqual(dispatch_request("GET", "/api/v1/status", "")[0], 200)

    def test_native_http_handler_forwards_admin_auth_for_get_and_head(self):
        store = self.store()
        server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        worker = threading.Thread(target=server.serve_forever, daemon=True)
        worker.start()
        try:
            with patch("backend.app._analytics_store", return_value=store), patch.dict(
                "os.environ", {"OPENCIGAN_ADMIN_TOKEN": "admin-secret"}
            ):
                for method in ("GET", "HEAD"):
                    conn = HTTPConnection("127.0.0.1", server.server_port, timeout=2)
                    try:
                        conn.request(method, "/api/v1/admin/analytics", headers={"Authorization": "Bearer admin-secret"})
                        response = conn.getresponse()
                        self.assertEqual(response.status, 200)
                        body = response.read()
                        if method == "HEAD":
                            self.assertEqual(body, b"")
                    finally:
                        conn.close()
        finally:
            server.shutdown()
            server.server_close()
            worker.join()

    def test_analytics_rate_limit_does_not_exhaust_data_limit(self):
        _rate_clients.clear()
        with patch("backend.app._analytics_store", return_value=self.store()):
            for _ in range(60):
                dispatch_request("POST", "/api/v1/analytics/pageview", "", client="analytics-test", request_body=b"{}")
            self.assertEqual(dispatch_request("POST", "/api/v1/analytics/pageview", "", client="analytics-test", request_body=b"{}")[0], 429)
            self.assertEqual(dispatch_request("GET", "/api/v1/schools", "", client="analytics-test")[0], 400)
        _rate_clients.clear()


if __name__ == "__main__":
    unittest.main()

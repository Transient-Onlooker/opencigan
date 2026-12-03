import json
import sqlite3
import tempfile
import unittest
from contextlib import closing
from datetime import datetime, timedelta
from pathlib import Path
from unittest.mock import Mock, patch

from backend.app import dispatch_request
from backend.access_logs import AccessLogRecorder, AccessLogStore, SEOUL
from backend.cache import Cache
from backend.school_name_store import SchoolNameStore


class AccessLogApiTests(unittest.TestCase):
    def test_school_mapping_path_prefers_explicit_and_derives_only_plain_log_file(self):
        from backend.app import _school_name_mapping_path

        with patch.dict("os.environ", {
            "OPENCIGAN_SCHOOL_MAPPING_DB": "configured.sqlite3",
            "OPENCIGAN_ACCESS_LOG_DB": "logs.sqlite3",
        }, clear=True):
            self.assertEqual(_school_name_mapping_path(), "configured.sqlite3")
        with patch.dict("os.environ", {
            "OPENCIGAN_SCHOOL_MAPPING_DB": "logs.sqlite3",
            "OPENCIGAN_ACCESS_LOG_DB": "logs.sqlite3",
        }, clear=True):
            self.assertIsNone(_school_name_mapping_path())
        with patch.dict("os.environ", {
            "OPENCIGAN_SCHOOL_MAPPING_DB": "",
            "OPENCIGAN_ACCESS_LOG_DB": "data/access.sqlite3",
        }, clear=True):
            self.assertEqual(
                _school_name_mapping_path(),
                "data/access.sqlite3.school-names.sqlite3",
            )
        for log_path in ("", ":memory:", "file:access?mode=memory"):
            with self.subTest(log_path=log_path), patch.dict("os.environ", {
                "OPENCIGAN_SCHOOL_MAPPING_DB": "",
                "OPENCIGAN_ACCESS_LOG_DB": log_path,
            }, clear=True):
                self.assertIsNone(_school_name_mapping_path())

    def test_only_fresh_successful_school_searches_are_queued_and_failures_are_isolated(self):
        from backend.app import dispatch_request

        school = {"id": "1234:Example High", "name": "Example High"}
        cache = Cache()
        with patch.dict("os.environ", {"OPENCIGAN_SCHOOL_MAPPING_DB": "mapping.sqlite3"}), \
             patch("backend.app._queue_school_name_observation") as observe, \
             patch("backend.app.search_schools", return_value=[school]) as upstream:
            fresh_response = dispatch_request("GET", "/api/v1/schools", "q=Example", cache_instance=cache)
            hit_response = dispatch_request("GET", "/api/v1/schools", "q=Example", cache_instance=cache)

        self.assertEqual(fresh_response[0], 200)
        self.assertEqual(hit_response[0], 200)
        upstream.assert_called_once_with("Example")
        observe.assert_called_once_with("school_search", [school])

        failed_cache = Cache(retry_delay=0)
        with patch.dict("os.environ", {"OPENCIGAN_SCHOOL_MAPPING_DB": "mapping.sqlite3"}), \
             patch("backend.app._queue_school_name_observation") as observe, \
             patch("backend.app.search_schools", side_effect=RuntimeError("upstream failed")):
            failed_response = dispatch_request(
                "GET", "/api/v1/schools", "q=Failure", cache_instance=failed_cache
            )
        self.assertEqual(failed_response[0], 503)
        observe.assert_not_called()

        exception_cache = Cache()
        with patch.dict("os.environ", {"OPENCIGAN_SCHOOL_MAPPING_DB": "mapping.sqlite3"}), \
             patch("backend.app._queue_school_name_observation", side_effect=OSError("store unavailable")), \
             patch("backend.app.search_schools", return_value=[school]):
            response = dispatch_request(
                "GET", "/api/v1/schools", "q=Example", cache_instance=exception_cache
            )
        self.assertEqual(response[0], 200)

    def test_admin_prefers_persisted_name_and_hides_cache_conflicts(self):
        store = AccessLogStore(":memory:")
        self.addCleanup(store.close)
        store.record({"datatype": "timetable", "school_id": "1234:Example High"})
        persisted = Mock()
        persisted.names.return_value = (
            {("timetable", "1234:Example High"): "Example High"}, set()
        )
        with patch.dict("os.environ", {"OPENCIGAN_ADMIN_TOKEN": "test-secret"}), \
             patch("backend.app._access_log_store", return_value=store), \
             patch("backend.app._school_name_store", return_value=persisted):
            status, _, body = dispatch_request(
                "GET", "/api/v1/admin/access-logs", "",
                request_headers={"Authorization": "Bearer test-secret"},
            )
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(body)["items"][0]["school_name"], "Example High")

        cache = Cache()
        cache.get(("neis_school_search", "Cached"), lambda: {"schools": [
            {"id": "B10:1234567", "name": "Cached Meal School"},
        ], "stale": False})
        store.record({"datatype": "meals", "school_id": "B10:1234567"})
        persisted.names.return_value = (
            {("meals", "B10:1234567"): "Different Meal School"}, set()
        )
        with patch.dict("os.environ", {"OPENCIGAN_ADMIN_TOKEN": "test-secret"}), \
             patch("backend.app._access_log_store", return_value=store), \
             patch("backend.app._school_name_store", return_value=persisted):
            status, _, body = dispatch_request(
                "GET", "/api/v1/admin/access-logs", "", cache_instance=cache,
                request_headers={"Authorization": "Bearer test-secret"},
            )
        self.assertEqual(status, 200)
        rows = json.loads(body)["items"]
        meal_row = next(row for row in rows if row["datatype"] == "meals")
        self.assertIsNone(meal_row["school_name"])

        persisted.names.return_value = ({}, {("meals", "B10:1234567")})
        with patch.dict("os.environ", {"OPENCIGAN_ADMIN_TOKEN": "test-secret"}), \
             patch("backend.app._access_log_store", return_value=store), \
             patch("backend.app._school_name_store", return_value=persisted):
            status, _, body = dispatch_request(
                "GET", "/api/v1/admin/access-logs", "", cache_instance=cache,
                request_headers={"Authorization": "Bearer test-secret"},
            )
        self.assertEqual(status, 200)
        rows = json.loads(body)["items"]
        meal_row = next(row for row in rows if row["datatype"] == "meals")
        self.assertIsNone(meal_row["school_name"])

    def test_unauthenticated_admin_request_does_not_create_school_name_store(self):
        with patch.dict("os.environ", {"OPENCIGAN_ADMIN_TOKEN": "test-secret"}), \
             patch("backend.app._school_name_store") as store_factory:
            status, _, _ = dispatch_request("GET", "/api/v1/admin/access-logs", "")
        self.assertEqual(status, 401)
        store_factory.assert_not_called()

    def test_school_name_store_failure_hides_unverified_names(self):
        store = AccessLogStore(":memory:")
        self.addCleanup(store.close)
        store.record({"datatype": "timetable", "school_id": "1234:Example High"})
        cache = Cache()
        cache.get(("school_search", "Example"), lambda: {"schools": [
            {"id": "1234:Example High", "name": "Example High"},
        ], "stale": False})
        failing_mapping_store = Mock()
        failing_mapping_store.names.side_effect = OSError("unavailable")
        with patch.dict("os.environ", {"OPENCIGAN_ADMIN_TOKEN": "test-secret"}), \
             patch("backend.app._access_log_store", return_value=store), \
             patch("backend.app._school_name_store", return_value=failing_mapping_store):
            status, _, body = dispatch_request(
                "GET", "/api/v1/admin/access-logs", "", cache_instance=cache,
                request_headers={"Authorization": "Bearer test-secret"},
            )
        self.assertEqual(status, 200)
        self.assertIsNone(json.loads(body)["items"][0]["school_name"])

    def test_access_log_names_use_only_unambiguous_cached_school_results(self):
        store = AccessLogStore(':memory:')
        self.addCleanup(store.close)
        for datatype, school_id in [('timetable', '1234:Example High'), ('meals', 'B10:1234567'), ('meals', 'B10:7654321')]:
            store.record({'datatype': datatype, 'school_id': school_id})
        cache = Cache()
        cache.get(('school_search', 'Example'), lambda: {'schools': [{'id': '1234:Example High', 'name': 'Example High'}]})
        cache.get(('neis_school_search', 'Example'), lambda: {'schools': [{'id': 'B10:1234567', 'name': 'Meal School'}]})
        with patch.dict('os.environ', {'OPENCIGAN_ADMIN_TOKEN': 'test-secret'}), patch('backend.app._access_log_store', return_value=store):
            status, headers, body = dispatch_request('GET', '/api/v1/admin/access-logs', '', cache_instance=cache,
                                                     request_headers={'Authorization': 'Bearer test-secret'})
        self.assertEqual(status, 200)
        self.assertEqual(headers['Cache-Control'], 'no-store')
        self.assertEqual({row['school_id']: row['school_name'] for row in json.loads(body)['items']}, {
            '1234:Example High': 'Example High', 'B10:1234567': 'Meal School', 'B10:7654321': None,
        })

    def test_school_usage_aggregates_typed_valid_ids_without_personal_fields(self):
        store = AccessLogStore(':memory:', retention_days=7)
        self.addCleanup(store.close)
        now = datetime.now(SEOUL)
        events = [
            ('timetable', '1234:Example High', '203.0.113.1', now),
            ('timetable', '1234:Example High', '203.0.113.2', now - timedelta(days=1)),
            ('meals', 'B10:1234567', '203.0.113.3', now),
            ('meals', '1234:Example High', '203.0.113.4', now),
            ('timetable', 'invalid', '203.0.113.5', now),
            ('other', '9999:Other', '203.0.113.6', now),
        ]
        for datatype, school_id, ip, received_at in events:
            store.record({
                'datatype': datatype, 'school_id': school_id, 'client_ip': ip,
                'route': '/api/v1/timetable', 'status': 200, 'cache_status': 'hit',
                'grade': '2', 'class_nm': '3',
            }, received_at=received_at)

        with patch('backend.app._school_usage_access_log_store', return_value=store), patch.dict(
            'os.environ', {'OPENCIGAN_ADMIN_TOKEN': 'test-secret'}
        ):
            status, headers, body = dispatch_request(
                'GET', '/api/v1/admin/school-usage', 'days=2&limit=10',
                request_headers={'Authorization': 'Bearer test-secret'},
            )
        payload = json.loads(body)
        self.assertEqual(status, 200)
        self.assertEqual(headers['Cache-Control'], 'no-store')
        self.assertEqual(payload['period_days'], 2)
        self.assertEqual(payload['retention_days'], 7)
        self.assertEqual(payload['items'], [
            {'datatype': 'timetable', 'school_id': '1234:Example High', 'school_name': None, 'requests': 2},
            {'datatype': 'meals', 'school_id': 'B10:1234567', 'school_name': None, 'requests': 1},
        ])
        serialized = json.dumps(payload)
        for private_value in ('203.0.113.', 'grade', 'class_nm'):
            self.assertNotIn(private_value, serialized)

    def test_school_usage_names_match_fresh_cache_ids_and_leave_conflicts_unresolved(self):
        store = AccessLogStore(':memory:', retention_days=7)
        self.addCleanup(store.close)
        for datatype, school_id in (
            ('timetable', '1234:Example High'),
            ('timetable', '5678:Example High'),
            ('meals', 'B10:1234567'),
        ):
            store.record({'datatype': datatype, 'school_id': school_id})

        cache = Cache()
        cache.get(('school_search', 'Example'), lambda: {'schools': [
            {'id': '1234:Example High', 'name': 'Example High', 'region': 'Region'},
            {'id': '5678:Example High', 'name': 'Example High', 'region': 'Region'},
        ], 'stale': False})
        cache.get(('neis_school_search', 'Example'), lambda: {'schools': [
            {'id': 'B10:1234567', 'name': 'NEIS Name', 'region': 'High', 'address': 'Address'},
        ], 'stale': False})
        cache.get(('neis_school_search', 'Other query'), lambda: {'schools': [
            {'id': 'B10:1234567', 'name': 'Conflicting Name', 'region': 'High', 'address': 'Address'},
        ], 'stale': False})

        with patch.dict('os.environ', {'OPENCIGAN_ADMIN_TOKEN': 'test-secret'}), patch(
            'backend.app._school_usage_access_log_store', return_value=store
        ):
            status, _, body = dispatch_request(
                'GET', '/api/v1/admin/school-usage', '', cache_instance=cache,
                request_headers={'Authorization': 'Bearer test-secret'},
            )

        items = json.loads(body)['items']
        self.assertEqual(status, 200)
        self.assertEqual({(item['datatype'], item['school_id']): item['school_name'] for item in items}, {
            ('timetable', '1234:Example High'): 'Example High',
            ('timetable', '5678:Example High'): 'Example High',
            ('meals', 'B10:1234567'): None,
        })

    def test_school_usage_ignores_expired_school_search_cache_entries(self):
        store = AccessLogStore(':memory:', retention_days=7)
        self.addCleanup(store.close)
        store.record({'datatype': 'timetable', 'school_id': '1234:Example High'})
        cache = Cache(ttl=1)
        cache.get(('school_search', 'Example'), lambda: {'schools': [
            {'id': '1234:Example High', 'name': 'Example High', 'region': 'Region'},
        ], 'stale': False})
        with patch('backend.cache.time.monotonic', return_value=10**12), patch.dict(
            'os.environ', {'OPENCIGAN_ADMIN_TOKEN': 'test-secret'}
        ), patch('backend.app._school_usage_access_log_store', return_value=store):
            status, _, body = dispatch_request(
                'GET', '/api/v1/admin/school-usage', '', cache_instance=cache,
                request_headers={'Authorization': 'Bearer test-secret'},
            )
        self.assertEqual(status, 200)
        self.assertIsNone(json.loads(body)['items'][0]['school_name'])

    def test_school_usage_auth_limits_and_disabled_storage(self):
        store = AccessLogStore(':memory:', retention_days=7)
        self.addCleanup(store.close)
        with patch.dict('os.environ', {'OPENCIGAN_ADMIN_TOKEN': 'test-secret'}), patch(
            'backend.app._school_usage_access_log_store', return_value=store
        ):
            auth = {'Authorization': 'Bearer test-secret'}
            self.assertEqual(dispatch_request('GET', '/api/v1/admin/school-usage', '')[0], 401)
            for query in ('days=8', 'days=0', 'limit=101', 'days=2&days=3', 'unknown=x'):
                with self.subTest(query=query):
                    self.assertEqual(dispatch_request('GET', '/api/v1/admin/school-usage', query, request_headers=auth)[0], 400)
        with patch.dict('os.environ', {'OPENCIGAN_ADMIN_TOKEN': 'test-secret'}), patch(
            'backend.app._school_usage_access_log_store', return_value=None
        ):
            self.assertEqual(dispatch_request('GET', '/api/v1/admin/school-usage', '', request_headers=auth)[0], 503)

    def test_school_usage_does_not_create_or_purge_persistent_data(self):
        with tempfile.TemporaryDirectory() as directory:
            logs = Path(directory) / 'access # log.sqlite3'
            names = Path(directory) / 'school names.sqlite3'
            env = {
                'OPENCIGAN_ACCESS_LOG_DB': str(logs),
                'OPENCIGAN_SCHOOL_MAPPING_DB': str(names),
                'OPENCIGAN_ADMIN_TOKEN': 'test-secret',
            }
            with patch.dict('os.environ', env):
                auth = {'Authorization': 'Bearer test-secret'}
                path = '/api/v1/admin/school-usage'
                self.assertEqual(dispatch_request('GET', path, '', request_headers=auth)[0], 503)
                self.assertFalse(logs.exists())
                store = AccessLogStore(logs)
                store.record({'datatype': 'timetable', 'school_id': '1234:Example High'})
                self.assertEqual(dispatch_request('GET', path, '', request_headers=auth)[0], 200)
                self.assertFalse(names.exists())
                SchoolNameStore(names).observe('timetable', [
                    {'id': '1234:Example High', 'name': 'Example High'},
                    {'id': '4321:Expired High', 'name': 'Expired High'},
                ])
                with closing(sqlite3.connect(logs)) as db, db:
                    db.execute("INSERT INTO access_logs(timestamp, day, client_ip, method, route, school_id, datatype, status, duration_ms, origin_class) VALUES ('2000-01-01', '2000-01-01', '', 'GET', '/api/v1/timetable', '4321:Expired High', 'timetable', 200, 1, 'unknown')")
                with closing(sqlite3.connect(names)) as db, db:
                    db.execute("UPDATE school_names SET observed_at='2000-01-01' WHERE school_id='4321:Expired High'")
                status, _, body = dispatch_request('GET', path, 'days=7', request_headers=auth)
                self.assertEqual(status, 200)
                self.assertEqual(json.loads(body)['items'], [
                    {'datatype': 'timetable', 'school_id': '1234:Example High', 'school_name': 'Example High', 'requests': 1},
                ])
                with closing(sqlite3.connect(logs)) as db:
                    self.assertEqual(db.execute("SELECT COUNT(*) FROM access_logs").fetchone()[0], 2)
                with closing(sqlite3.connect(names)) as db:
                    self.assertEqual(db.execute("SELECT COUNT(*) FROM school_names").fetchone()[0], 2)

    def test_school_usage_limit_counts_only_exactly_valid_ids(self):
        store = AccessLogStore(':memory:', retention_days=7)
        self.addCleanup(store.close)
        for school_id, count in (
            ('1:Highest', 3), ('2:Next', 2),
            *((f'{code}:Invalid\x01Name', 5) for code in range(10, 20)),
        ):
            for _ in range(count):
                store.record({'datatype': 'timetable', 'school_id': school_id})

        result = store.school_usage(7, limit=1)
        self.assertEqual(result['items'], [
            {'datatype': 'timetable', 'school_id': '1:Highest', 'school_name': None, 'requests': 3},
        ])
        self.assertTrue(result['has_more'])
        limited = store.school_usage(7, limit=2)
        self.assertEqual([item['school_id'] for item in limited['items']], ['1:Highest', '2:Next'])
        self.assertFalse(limited['has_more'])

    def test_common_admin_rate_limit_includes_suggestion_routes(self):
        with patch('backend.app._rate_allowed', return_value=12) as rate:
            for path in ('/api/v1/admin/suggestions', '/api/v1/admin/suggestions/abcdefghijklmnopqrstuvwx',
                         '/api/v1/admin/school-usage'):
                status, headers, _ = dispatch_request('GET', path, '', client='203.0.113.9')
                self.assertEqual(status, 429)
                self.assertEqual(headers['Retry-After'], '12')
            self.assertEqual(rate.call_args_list[0].args[0], ('admin', '203.0.113.9'))

    def test_admin_errors_include_standard_error_and_code(self):
        with patch.dict('os.environ', {'OPENCIGAN_ADMIN_TOKEN': 'test-secret'}), \
             patch('backend.app._access_log_store', return_value=None):
            for method, query, auth, expected in (
                ('GET', '', '', 401),
                ('POST', '', 'Bearer test-secret', 405),
                ('GET', 'limit=invalid', 'Bearer test-secret', 400),
                ('GET', '', 'Bearer test-secret', 503),
            ):
                with self.subTest(status=expected):
                    status, headers, body = dispatch_request(method, '/api/v1/admin/access-logs', query,
                                                             request_headers={'Authorization': auth})
                    self.assertEqual(status, expected)
                    self.assertEqual(int(headers['Content-Length']), len(body))
                    payload = json.loads(body)
                    self.assertIsInstance(payload['error'], str)
                    self.assertIsInstance(payload['code'], str)

    def test_recorded_request_round_trips_through_authenticated_query(self):
        store = AccessLogStore(':memory:')
        recorder = AccessLogRecorder(lambda: store)
        self.addCleanup(store.close)
        self.addCleanup(recorder.close)
        config = {'OPENCIGAN_ACCESS_LOG_DB': ':memory:', 'OPENCIGAN_SCHOOL_MAPPING_DB': '', 'OPENCIGAN_ADMIN_TOKEN': 'test-secret'}
        with patch.dict('os.environ', config), patch('backend.app._access_log_recorder', recorder), patch('backend.app._access_log_store', return_value=store):
            with patch('backend.app._dispatch_request', return_value=(200, {'Content-Type': 'application/json'}, b'{"cacheStatus":"hit"}')):
                dispatch_request('GET', '/api/v1/timetable', 'school=2%3AExample&grade=2&class=3&week=2026-11-09&token=private', client='203.0.113.1', request_headers={'User-Agent': 'OpenCigan-Test/1.0'})
            self.assertTrue(recorder.flush(timeout=2))
            status, _, body = dispatch_request('GET', '/api/v1/admin/access-logs', 'grade=2&class=3', request_headers={'Authorization': 'Bearer test-secret'})
            self.assertEqual(status, 200)
            row = json.loads(body)['items'][0]
            self.assertEqual(row['school_id'], '2:Example')
            self.assertEqual(row['cache_status'], 'hit')
            self.assertEqual(row['user_agent'], 'OpenCigan-Test/1.0')
            self.assertEqual(row['week'], '2026-11-09')
            self.assertTrue(row['timestamp'].endswith('+09:00'))
            self.assertNotIn('private', json.dumps(row))

    def test_authentication_and_filters_and_csv(self):
        store = Mock()
        store.query.return_value = {'items': [], 'next_cursor': None}
        store.export_csv.return_value = 'timestamp,client_ip\r\n'
        with patch.dict('os.environ', {'OPENCIGAN_ADMIN_TOKEN': 'test-secret'}), patch('backend.app._access_log_store', return_value=store):
            for authorization in ['', 'Bearer wrong']:
                status, headers, _ = dispatch_request('GET', '/api/v1/admin/access-logs', '', request_headers={'Authorization': authorization})
                self.assertEqual(status, 401)
                self.assertEqual(headers['Cache-Control'], 'no-store')
            auth = {'Authorization': 'Bearer test-secret'}
            status, _, body = dispatch_request('GET', '/api/v1/admin/access-logs', 'client_ip=203.0.113.1&grade=2&class=3&start_day=2026-11-01&end_day=2026-11-15&limit=20', request_headers=auth)
            self.assertEqual(status, 200)
            self.assertEqual(json.loads(body)['items'], [])
            store.query.assert_called_once_with({'client_ip': '203.0.113.1', 'grade': '2', 'class': '3', 'start_day': '2026-11-01', 'end_day': '2026-11-15'}, cursor=None, limit=20)
            status, headers, body = dispatch_request('GET', '/api/v1/admin/access-logs', 'format=csv', request_headers=auth)
            self.assertEqual(status, 200)
            self.assertTrue(body.startswith(b'\xef\xbb\xbf'))
            self.assertIn('text/csv', headers['Content-Type'])

    def test_invalid_admin_queries_and_disabled_storage(self):
        with patch.dict('os.environ', {'OPENCIGAN_ADMIN_TOKEN': 'test-secret'}), patch('backend.app._access_log_store', return_value=None):
            auth = {'Authorization': 'Bearer test-secret'}
            for query in ['limit=101', 'limit=x', 'cursor=-2', 'grade=7', 'status=999', 'class=100',
                          'start_day=2026-02-30', 'start_day=2026-11-15&end_day=2026-11-01',
                          'origin_class=trusted', 'q=secret', 'format=csv&format=json']:
                with self.subTest(query=query):
                    self.assertEqual(dispatch_request('GET', '/api/v1/admin/access-logs', query, request_headers=auth)[0], 400)
            self.assertEqual(dispatch_request('GET', '/api/v1/admin/access-logs', '', request_headers=auth)[0], 503)

    def test_only_allowed_fields_recorded_and_admin_requests_excluded(self):
        with patch.dict('os.environ', {'OPENCIGAN_ACCESS_LOG_DB': 'synthetic.sqlite', 'ALLOWED_ORIGIN': 'https://frontend.example'}), patch('backend.app._access_log_recorder') as recorder:
            dispatch_request('GET', '/api/v1/unknown/secret', 'q=private&token=sensitive&school=private&grade=sensitive&week=private', client='203.0.113.1', request_origin='https://frontend.example', request_headers={'Authorization': 'Bearer sensitive', 'Referer': 'https://frontend.example/meals?token=private'})
            event = recorder.submit.call_args[0][0]
            self.assertEqual(event['route'], '/unknown')
            self.assertEqual(event['client_ip'], '203.0.113.1')
            self.assertEqual(event['origin_class'], 'frontend')
            received_at = recorder.submit.call_args.kwargs['received_at']
            self.assertEqual(received_at.utcoffset().total_seconds(), 9 * 3600)
            self.assertNotIn('private', json.dumps(event))
            self.assertNotIn('sensitive', json.dumps(event))
            recorder.reset_mock()
            dispatch_request('GET', '/api/v1/admin/access-logs', '')
            recorder.submit.assert_not_called()

    def test_logging_off_by_default_does_not_submit(self):
        with patch.dict('os.environ', {'OPENCIGAN_ACCESS_LOG_DB': ''}), patch('backend.app._access_log_recorder') as recorder:
            dispatch_request('GET', '/api/v1/status', '')
            recorder.submit.assert_not_called()

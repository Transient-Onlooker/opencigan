import json
import unittest
from datetime import datetime
from itertools import chain, repeat
from types import SimpleNamespace
from unittest.mock import Mock, patch

from backend.app import dispatch_request
from backend.cache import Cache
from backend.shutter import Shutter


class WeekendTests(unittest.TestCase):
    def setUp(self):
        self.cache = Cache()
        self.shutter = Shutter(load_fn=lambda: 0)
        self.clock = Mock(wraps=datetime)
        self.clock.now.return_value = datetime(2026, 12, 13, 12)
        for module in ('timetable', 'calendar_routes'):
            self.enterContext(patch('backend.' + module + '.datetime', self.clock))
        self.enterContext(patch('backend.timetable.configure_comcigan_proxy'))
        lesson = SimpleNamespace(period=1, subject='Math', teacher='A', replaced=False)
        self.source = Mock(return_value=SimpleNamespace(
            start_date='2026-12-14', update_date=None,
            timetable=[[], [[], [[], [lesson]]]]))
        self.enterContext(patch.dict('sys.modules', {'pycomcigan': SimpleNamespace(TimeTable=self.source)}))

    def request(self, options='week=2026-12-07'):
        suffix = '.ics' if options.startswith('weeks=') else ''
        return dispatch_request('GET', '/api/v1/timetable' + suffix,
                                'school=1:Example&grade=1&class=1&' + options,
                                cache_instance=self.cache, shutter_instance=self.shutter)

    def test_cold_weekend_does_not_relabel_or_repeat_fetch(self):
        for day in (12, 13):
            self.cache = Cache()
            self.clock.now.return_value = datetime(2026, 12, day, 12)
            status, _, body = self.request()
            self.assertEqual((status, json.loads(body)['code']), (404, 'week_unavailable'))
        for weeks in (1, 2):
            for mode in ('periods', 'summary'):
                status, headers, body = self.request(f'weeks={weeks}&mode={mode}')
                self.assertEqual(status, 200)
                self.assertEqual(headers['X-OpenCigan-Skipped-Week'], '2026-12-07')
                self.assertIn(b'DTSTART;VALUE=DATE:20261214', body)
                self.assertNotIn(b'20261207', body)
                self.assertEqual(body.count(b'BEGIN:VEVENT'), 1)
        self.assertEqual(self.source.call_count, 3)
        self.clock.now.return_value = datetime(2026, 12, 14)
        self.assertEqual(self.request()[0], 400)
        self.assertEqual(self.request('week=2026-12-14')[0], 200)

    def test_only_verified_same_week_survives_weekend(self):
        key = ('timetable', '1:Example', '2026-12-07')
        for verified, week, age, expected in (
            (True, key[2], 60, 200), (False, key[2], 60, 404),
            (True, '2026-12-14', 60, 404), (True, key[2], 73, 404)):
            self.cache = Cache()
            with patch('backend.cache.time.monotonic', return_value=0):
                self.cache.get(key, lambda: dict(schoolId=key[1], weekStart=week,
                                                sourceWeekVerified=verified, records=[], stale=False))
            with patch('backend.cache.time.monotonic', return_value=age * 3600):
                for _ in range(2):
                    status, _, body = self.request()
                    self.assertEqual(status, expected)
                    if status == 200:
                        self.assertTrue(json.loads(body)['stale'])

    def test_network_failure_never_advances_calendar(self):
        self.source.side_effect = TimeoutError()
        self.assertEqual(self.request('weeks=2')[0], 503)
        self.assertEqual(self.source.call_count, 1)

    def test_first_calendar_lookup_recomputes_weeks_after_sunday_midnight(self):
        sunday = datetime(2026, 12, 13, 23, 59, 59)
        monday = datetime(2026, 12, 14)
        self.clock.now.side_effect = chain([sunday], repeat(monday))
        first = self.source.return_value
        second = SimpleNamespace(**{**vars(first), 'start_date': '2026-12-21'})
        self.source.side_effect = [first, second]

        status, headers, body = self.request('weeks=2')

        self.assertEqual(status, 200)
        self.assertNotIn('X-OpenCigan-Skipped-Week', headers)
        self.assertNotIn(b'20261207', body)
        self.assertIn(b'DTSTART;VALUE=DATE:20261214', body)
        self.assertIn(b'DTSTART;VALUE=DATE:20261221', body)
        self.assertEqual([call.kwargs['week_num'] for call in self.source.call_args_list], [0, 1])

    def test_cached_week_does_not_bypass_midnight_rollover(self):
        monday = datetime(2026, 12, 14)
        self.clock.now.side_effect = chain([datetime(2026, 12, 13, 23, 59, 59)], repeat(monday))
        with patch('backend.app._cached_timetable', return_value=(
                dict(schoolId='1:Example', weekStart='2026-12-14', records=[], stale=False), 'hit')) as cached:
            self.assertEqual(self.request('weeks=1')[0], 200)
        cached.assert_called_once_with('1:Example', '2026-12-14', self.cache, refresh_origin='calendar')

    def test_calendar_does_not_retry_range_error_without_week_change(self):
        from backend.timetable import TimetableWeekRangeError
        with patch('backend.app._cached_timetable', side_effect=TimetableWeekRangeError()) as cached:
            self.assertEqual(self.request('weeks=2')[0], 400)
        cached.assert_called_once()
        self.source.assert_not_called()

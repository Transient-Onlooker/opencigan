import json
import os
import sqlite3
import tempfile
import unittest
from datetime import datetime, time, timedelta, timezone
from contextlib import closing
from pathlib import Path
from unittest.mock import patch

from backend.cache import Cache
from backend.history import HistoryStore
from backend.scheduled_lessons import KST
from backend.scheduled_store import ScheduledStore
from backend.scheduled_worker import _history_summary, _lesson, main, run_once
from backend.webhook_store import WebhookStore


class ScheduledLessonFormattingTests(unittest.TestCase):
    def test_nullable_teacher_is_not_an_invalid_lesson(self):
        self.assertEqual(_lesson({"subject": "수학", "teacher": None}), "수학")
        self.assertEqual(_lesson({"subject": "수학"}), "수학")
        with self.assertRaises(ValueError):
            _lesson({"subject": "수학", "teacher": 123})

    def test_summary_filters_nullable_teacher_without_crashing(self):
        now = datetime(2026, 11, 16, 8, tzinfo=KST)
        class Store:
            def _connect(self):
                db = sqlite3.connect(":memory:")
                db.row_factory = sqlite3.Row
                db.execute("CREATE TABLE changes (id INTEGER, school TEXT, grade INTEGER, class_number INTEGER, date TEXT, period INTEGER, type TEXT, before_json TEXT, after_json TEXT, observed_at TEXT)")
                db.execute("INSERT INTO changes VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                           (1, "2:School", 1, 1, "2026-11-16", 1, "changed",
                            json.dumps({"subject": "Math", "teacher": None}), json.dumps({"subject": "Math", "teacher": "Kim"}),
                            (now - timedelta(minutes=10)).astimezone(timezone.utc).isoformat()))
                return db
        schedule = {"school": "2:School", "grade": 1, "classroom": 1}
        result = _history_summary(Store(), schedule, now.date(), now, {"teacher": "Kim"})
        self.assertEqual(len(result), 1)
        self.assertIn("Kim", result[0])
        self.assertEqual(_history_summary(Store(), schedule, now.date(), now, {"teacher": "Lee"}), [])
        self.assertEqual(len(_history_summary(Store(), schedule, now.date(), now, {"subject": "Math"})), 1)

    def test_worker_queues_summary_with_nullable_teacher(self):
        now = datetime(2026, 11, 16, 8, tzinfo=KST)
        class Store:
            def __init__(self):
                self.body = None
            def prune_occurrences(self, _day):
                pass
            def active_schedules(self):
                return [{"subscription_id": "a" * 24, "mode": "daily_summary", "time_kst": "07:30",
                         "revision": 1, "school": "2:School", "grade": 1, "classroom": 1,
                         "provider": "discord", "filters_json": '{"teacher":"Kim"}', "template_json": None}]
            def already_handled(self, *_args):
                return self.body is not None
            def _connect(self):
                db = sqlite3.connect(":memory:")
                db.row_factory = sqlite3.Row
                db.execute("CREATE TABLE changes (id INTEGER, school TEXT, grade INTEGER, class_number INTEGER, date TEXT, period INTEGER, type TEXT, before_json TEXT, after_json TEXT, observed_at TEXT)")
                db.execute("INSERT INTO changes VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                           (1, "2:School", 1, 1, "2026-11-16", 1, "changed",
                            json.dumps({"subject": "Math", "teacher": None}), json.dumps({"subject": "Math", "teacher": "Kim"}),
                            (now - timedelta(minutes=40)).astimezone(timezone.utc).isoformat()))
                return db
            def enqueue_due(self, _id, _revision, _day, body, _due, **_kwargs):
                self.body = json.loads(body)
                return True
        store = Store()
        self.assertEqual(run_once(store, None, None, now, enabled=True), 1)
        self.assertIn("Math → Math · Kim", store.body["content"])
        self.assertEqual(run_once(store, None, None, now, enabled=True), 0)


class ScheduledWorkerTests(unittest.TestCase):
    def setUp(self):
        root = Path.home() / "AppData" / "Local" / "Temp" if os.name == "nt" else None
        self.directory = tempfile.TemporaryDirectory(dir=root)
        self.addCleanup(self.directory.cleanup)
        self.path = Path(self.directory.name) / "history.sqlite"
        self.history = HistoryStore(self.path)
        self.webhooks = WebhookStore(self.path)
        self.schedules = ScheduledStore(self.path)
        self.now = datetime.now(KST).replace(hour=8, minute=0, second=0, microsecond=0)
        self.day = self.now.date()
        self.week = (self.day - timedelta(days=self.day.weekday())).isoformat()

    def subscribe(self, mode, clock="07:30", subject=None):
        subscription = self.webhooks.create("2:Example School", 2, 3, "https://discord.com/api/webhooks/123/secret")
        self.schedules.set_schedule(subscription["id"], subscription["token"], mode, clock, subject)
        return subscription

    def timetable(self):
        return {"schoolId": "2:Example School", "weekStart": self.week, "stale": False,
                "fetchedAt": (self.now - timedelta(minutes=5)).isoformat(), "records": [
                    {"date": self.day.isoformat(), "grade": 2, "class": 3, "period": 1, "subject": "체육", "teacher": "Kim"},
                    {"date": self.day.isoformat(), "grade": 2, "class": 3, "period": 3, "subject": "체육", "teacher": "Kim"},
                ]}

    def test_default_is_inert(self):
        self.assertEqual(run_once(None, None, None, self.now), 0)
        with patch.dict("os.environ", {}, clear=True), self.assertRaises(SystemExit):
            main()

    def test_per_subject_times_messages_and_idempotency(self):
        subscription = self.webhooks.create('2:Example School', 2, 3, 'https://discord.com/api/webhooks/123/secret')
        subjects = ['체육', '음악']
        options = [{'subject': '체육', 'time': '07:30', 'message': '체육 {period}교시'},
                   {'subject': '음악', 'time': '08:01', 'message': '음악 {period}교시'}]
        self.schedules.set_schedule(subscription['id'], subscription['token'], 'subject_prep', '07:30', subjects[0],
                                    subjects=subjects, subject_options=options)
        data = self.timetable()
        data['records'].append({'date': self.day.isoformat(), 'grade': 2, 'class': 3, 'period': 4, 'subject': '음악'})
        cache = Cache()
        self.assertEqual(run_once(self.schedules, cache, lambda *_: data, self.now, enabled=True), 1)
        self.assertEqual(run_once(self.schedules, cache, lambda *_: data, self.now, enabled=True), 0)
        self.assertEqual(run_once(self.schedules, cache, lambda *_: data, self.now + timedelta(minutes=2), enabled=True), 1)
        self.assertEqual(run_once(self.schedules, cache, lambda *_: data, self.now + timedelta(minutes=2), enabled=True), 0)
        with closing(sqlite3.connect(self.path)) as db:
            bodies = [json.loads(row[0])['content'] for row in db.execute('SELECT body FROM webhook_deliveries ORDER BY id')]
        self.assertEqual(bodies, ['체육 1, 3교시', '음악 4교시'])

    def test_oversized_rendered_subject_message_falls_back_to_default(self):
        subscription = self.webhooks.create('2:Example School', 2, 3, 'https://discord.com/api/webhooks/123/secret')
        options = [{'subject': '체육', 'time': '07:30', 'message': '{school}' * 140}]
        self.schedules.set_schedule(subscription['id'], subscription['token'], 'subject_prep', '07:30', '체육',
                                    subjects=['체육'], subject_options=options)
        self.assertEqual(run_once(self.schedules, Cache(), lambda *_: self.timetable(), self.now, enabled=True), 1)
        with closing(sqlite3.connect(self.path)) as db:
            content = json.loads(db.execute('SELECT body FROM webhook_deliveries').fetchone()[0])['content']
        self.assertIn('체육 · 1교시, 3교시', content)

    def test_subject_options_do_not_queue_or_retire_on_stale_data(self):
        subscription = self.webhooks.create('2:Example School', 2, 3, 'https://discord.com/api/webhooks/123/secret')
        options = [{'subject': '체육', 'time': '07:30', 'message': None}]
        self.schedules.set_schedule(subscription['id'], subscription['token'], 'subject_prep', '07:30', '체육',
                                    subjects=['체육'], subject_options=options)
        stale = {**self.timetable(), 'stale': True}
        self.assertEqual(run_once(self.schedules, Cache(), lambda *_: stale, self.now, enabled=True), 0)
        self.assertFalse(self.schedules.already_handled(subscription['id'], 'subject_prep', self.day.isoformat(), '체육'))
        self.assertEqual(run_once(self.schedules, Cache(), lambda *_: self.timetable(), self.now, enabled=True), 1)

    def test_morning_is_deduplicated_and_same_school_fetch_is_shared(self):
        first = self.subscribe("subject_prep", subject="체육")
        second = self.subscribe("subject_prep", subject="체육")
        calls = []
        def fetch(school, week):
            calls.append((school, week))
            return self.timetable()
        cache = Cache()
        self.assertEqual(run_once(self.schedules, cache, fetch, self.now, enabled=True), 2)
        self.assertEqual(run_once(self.schedules, cache, fetch, self.now + timedelta(minutes=1), enabled=True), 0)
        self.assertEqual(calls, [("2:Example School", self.week)])
        self.assertEqual(len(self.webhooks.deliveries(first["id"], first["token"])), 1)
        self.assertEqual(len(self.webhooks.deliveries(second["id"], second["token"])), 1)
        delivery = self.webhooks.claim(now=self.now.timestamp())
        self.assertIn("1교시, 3교시", json.loads(delivery["body"])["content"])

    def test_multiple_subjects_share_one_fetch_and_one_delivery(self):
        sub = self.subscribe('subject_prep', subject='체육')
        self.schedules.set_schedule(sub['id'], sub['token'], 'subject_prep', '07:30', '체육', subjects=['체육', '음악'])
        data = self.timetable()
        data['records'].extend([{**data['records'][0], 'subject': '음악'}, {**data['records'][0], 'subject': '음악'}])
        calls = []
        def fetch(*args):
            calls.append(args)
            return data
        cache = Cache()
        self.assertEqual(run_once(self.schedules, cache, fetch, self.now, enabled=True), 1)
        self.assertEqual(run_once(self.schedules, cache, fetch, self.now, enabled=True), 0)
        self.assertEqual(len(calls), 1)
        body = json.loads(self.webhooks.claim(now=self.now.timestamp())['body'])['content']
        self.assertIn('체육 · 1교시, 3교시', body)
        self.assertIn('음악 · 1교시', body)
        self.assertEqual(body.count('음악 · 1교시'), 1)

    def test_worker_reads_legacy_schedule_before_new_table_exists(self):
        sub = self.subscribe('subject_prep', subject='체육')
        with closing(self.schedules._connect()) as db:
            db.execute('DROP TABLE scheduled_subject_sets')
        self.assertEqual(run_once(self.schedules, Cache(), lambda *_: self.timetable(), self.now, enabled=True), 1)
        body = json.loads(self.webhooks.claim(now=self.now.timestamp())['body'])['content']
        self.assertIn('체육 · 1교시, 3교시', body)
        self.assertEqual(len(self.webhooks.deliveries(sub['id'], sub['token'])), 1)

    def test_stale_or_failed_data_never_queues_and_can_recover(self):
        sub = self.subscribe("subject_prep", subject="체육")
        stale = {**self.timetable(), "stale": True}
        self.assertEqual(run_once(self.schedules, Cache(), lambda *_: stale, self.now, enabled=True), 0)
        self.assertEqual(run_once(self.schedules, Cache(), lambda *_: (_ for _ in ()).throw(TimeoutError()), self.now, enabled=True), 0)
        self.assertEqual(self.webhooks.deliveries(sub["id"], sub["token"]), [])
        self.assertEqual(run_once(self.schedules, Cache(), lambda *_: self.timetable(), self.now, enabled=True), 1)

    def test_failed_fetch_respects_backoff_before_recovery(self):
        sub = self.subscribe("subject_prep", subject="Math")
        timetable = self.timetable()
        for record in timetable["records"]:
            record["subject"] = "Math"
        calls = []

        def fetch(*_):
            calls.append(1)
            if len(calls) == 1:
                raise TimeoutError()
            return timetable

        cache = Cache(retry_delay=60)
        with patch("backend.cache.time.monotonic", return_value=100):
            self.assertEqual(run_once(self.schedules, cache, fetch, self.now, enabled=True), 0)
            self.assertEqual(run_once(self.schedules, cache, fetch, self.now, enabled=True), 0)
        self.assertEqual(len(calls), 1)
        self.assertEqual(self.webhooks.deliveries(sub["id"], sub["token"]), [])
        with patch("backend.cache.time.monotonic", return_value=161):
            self.assertEqual(run_once(self.schedules, cache, fetch, self.now, enabled=True), 1)
        self.assertEqual(len(calls), 2)

    def test_reconfiguration_during_fetch_does_not_queue_old_revision(self):
        sub = self.subscribe("subject_prep", subject="체육")
        def fetch(*_):
            self.schedules.set_schedule(sub["id"], sub["token"], "immediate", "07:30")
            return self.timetable()
        self.assertEqual(run_once(self.schedules, Cache(), fetch, self.now, enabled=True), 0)
        self.assertEqual(self.webhooks.deliveries(sub["id"], sub["token"]), [])

    def test_filter_change_during_fetch_does_not_queue_old_selection(self):
        sub = self.subscribe("subject_prep", subject="체육")
        def fetch(*_):
            self.webhooks.update_filters(sub["id"], sub["token"], {"teacher": "Other"})
            return self.timetable()
        cache = Cache()
        self.assertEqual(run_once(self.schedules, cache, fetch, self.now, enabled=True), 0)
        self.assertEqual(self.webhooks.deliveries(sub["id"], sub["token"]), [])
        self.assertEqual(run_once(self.schedules, cache, fetch, self.now, enabled=True), 0)
        self.assertTrue(self.schedules.already_handled(sub["id"], "subject_prep", self.day.isoformat()))

    def test_custom_template_applies_to_scheduled_notification_safely(self):
        sub = self.subscribe("subject_prep", subject="체육")
        self.webhooks.update_template(sub["id"], sub["token"], "{type}: {after} {period} <@all> https://example.com", True)
        self.assertEqual(run_once(self.schedules, Cache(), lambda *_: self.timetable(), self.now, enabled=True), 1)
        body = json.loads(self.webhooks.claim(now=self.now.timestamp())["body"])
        self.assertEqual(body["allowed_mentions"], {"parse": []})
        self.assertIn("체육 · 1교시, 3교시", body["embeds"][0]["description"])
        self.assertIn("＜@all＞", body["embeds"][0]["description"])
        self.assertNotIn("https://example.com", body["embeds"][0]["description"])

    def test_template_change_during_fetch_does_not_queue_old_template(self):
        sub = self.subscribe("subject_prep", subject="체육")
        self.webhooks.update_template(sub["id"], sub["token"], "Old {after}")
        def fetch(*_):
            self.webhooks.update_template(sub["id"], sub["token"], "New {after}")
            return self.timetable()
        cache = Cache()
        self.assertEqual(run_once(self.schedules, cache, fetch, self.now, enabled=True), 0)
        self.assertEqual(self.webhooks.deliveries(sub["id"], sub["token"]), [])
        self.assertEqual(run_once(self.schedules, cache, fetch, self.now, enabled=True), 1)
        self.assertIn("New", json.loads(self.webhooks.claim(now=self.now.timestamp())["body"])["content"])

    def test_invalid_template_falls_back_to_default(self):
        sub = self.subscribe("subject_prep", subject="체육")
        with closing(sqlite3.connect(self.path)) as db:
            db.execute("UPDATE webhook_subscriptions SET template_json=? WHERE id=?", ('{invalid', sub['id']))
            db.commit()
        self.assertEqual(run_once(self.schedules, Cache(), lambda *_: self.timetable(), self.now, enabled=True), 1)
        self.assertIn("체육 · 1교시, 3교시", json.loads(self.webhooks.claim(now=self.now.timestamp())["body"])["content"])

    def test_legacy_database_without_template_column_uses_default(self):
        self.subscribe("subject_prep", subject="체육")
        with closing(sqlite3.connect(self.path)) as db:
            db.execute("ALTER TABLE webhook_subscriptions DROP COLUMN template_json")
            db.commit()
        self.assertEqual(run_once(self.schedules, Cache(), lambda *_: self.timetable(), self.now, enabled=True), 1)
        self.assertIn("체육", json.loads(self.webhooks.claim(now=self.now.timestamp())["body"])["content"])

    def test_no_matching_lesson_is_recorded_without_queueing(self):
        sub = self.subscribe("subject_prep", subject="Music")
        cache = Cache()
        self.assertEqual(run_once(self.schedules, cache, lambda *_: self.timetable(), self.now, enabled=True), 0)
        self.assertTrue(self.schedules.already_handled(sub["id"], "subject_prep", self.day.isoformat()))
        self.assertEqual(self.webhooks.deliveries(sub["id"], sub["token"]), [])

    def test_summary_applies_change_filters_and_queues_once(self):
        sub = self.subscribe("daily_summary")
        self.webhooks.update_filters(sub["id"], sub["token"], {"subject": "Science", "type": "changed"})
        lesson = {"date": self.day.isoformat(), "grade": 2, "class": 3, "period": 1, "subject": "Math", "teacher": "Kim"}
        with patch.dict("os.environ", {"OPENCIGAN_SCHEDULER_ENABLED": "1"}):
            self.history.observe("2:Example School", self.week, [lesson], self.now - timedelta(minutes=40))
            self.history.observe("2:Example School", self.week, [{**lesson, "subject": "Science"}], self.now - timedelta(minutes=35))
        self.assertEqual(run_once(self.schedules, Cache(), lambda *_: self.fail("summary must not fetch"), self.now, enabled=True), 1)
        self.assertEqual(run_once(self.schedules, Cache(), lambda *_: self.fail("summary must not fetch"), self.now, enabled=True), 0)
        delivery = self.webhooks.claim(now=self.now.timestamp())
        self.assertIn("Math", json.loads(delivery["body"])["content"])
        self.assertIn("Science", json.loads(delivery["body"])["content"])
        self.assertEqual(len(self.webhooks.deliveries(sub["id"], sub["token"])), 1)

    def test_summary_uses_google_chat_template(self):
        sub = self.webhooks.create("2:Example School", 2, 3, "https://chat.googleapis.com/v1/spaces/ABC/messages?key=key&token=token")
        self.schedules.set_schedule(sub["id"], sub["token"], "daily_summary", "07:30", None)
        self.webhooks.update_template(sub["id"], sub["token"], "{type}: {after}")
        lesson = {"date": self.day.isoformat(), "grade": 2, "class": 3, "period": 1, "subject": "Math", "teacher": "Kim"}
        with patch.dict("os.environ", {"OPENCIGAN_SCHEDULER_ENABLED": "1"}):
            self.history.observe("2:Example School", self.week, [lesson], self.now - timedelta(minutes=40))
            self.history.observe("2:Example School", self.week, [{**lesson, "subject": "Science"}], self.now - timedelta(minutes=35))
        self.assertEqual(run_once(self.schedules, Cache(), lambda *_: self.fail("summary must not fetch"), self.now, enabled=True), 1)
        body = json.loads(self.webhooks.claim(now=self.now.timestamp())["body"])
        self.assertIn("하루 변경 요약", body["text"])
        self.assertIn("Math", body["text"])

    def test_summary_does_not_include_changes_observed_after_due_time(self):
        sub = self.subscribe("daily_summary")
        lesson = {"date": self.day.isoformat(), "grade": 2, "class": 3, "period": 1, "subject": "Math", "teacher": "Kim"}
        with patch.dict("os.environ", {"OPENCIGAN_SCHEDULER_ENABLED": "1"}):
            self.history.observe("2:Example School", self.week, [lesson], self.now - timedelta(minutes=40))
            self.history.observe("2:Example School", self.week, [{**lesson, "subject": "Science"}], self.now - timedelta(minutes=20))
        self.assertEqual(run_once(self.schedules, Cache(), lambda *_: self.fail("summary must not fetch"), self.now, enabled=True), 0)
        self.assertEqual(self.webhooks.deliveries(sub["id"], sub["token"]), [])
        tomorrow = self.now + timedelta(days=1)
        self.assertEqual(run_once(self.schedules, Cache(), lambda *_: self.fail("summary must not fetch"), tomorrow, enabled=True), 1)
        delivery = self.webhooks.claim(now=tomorrow.timestamp())
        self.assertIn("Science", json.loads(delivery["body"])["content"])
        self.assertEqual(run_once(self.schedules, Cache(), lambda *_: self.fail("summary must not fetch"), tomorrow, enabled=True), 0)

    def test_preparation_delivery_expires_after_midnight_including_retry(self):
        sub = self.subscribe("subject_prep", subject="체육")
        self.assertEqual(run_once(self.schedules, Cache(), lambda *_: self.timetable(), self.now, enabled=True), 1)
        delivery = self.webhooks.claim(now=self.now.timestamp())
        self.webhooks.finish(delivery['id'], delivery['leaseToken'],
                             {'delivered': False, 'retryable': True, 'status': None, 'retryAfter': None}, now=self.now.timestamp())
        tomorrow = datetime.combine(self.day + timedelta(days=1), time.min, KST)
        self.assertIsNone(self.webhooks.claim(now=tomorrow.timestamp()))
        self.assertEqual(self.webhooks.deliveries(sub['id'], sub['token'])[0]['state'], 'canceled')

    def test_per_subject_preparation_expires_before_first_claim(self):
        sub = self.webhooks.create('2:Example School', 2, 3, 'https://discord.com/api/webhooks/123/secret')
        options = [{'subject': '체육', 'time': '07:30', 'message': None}]
        self.schedules.set_schedule(sub['id'], sub['token'], 'subject_prep', '07:30', '체육',
                                    subjects=['체육'], subject_options=options)
        self.assertEqual(run_once(self.schedules, Cache(), lambda *_: self.timetable(), self.now, enabled=True), 1)
        tomorrow = datetime.combine(self.day + timedelta(days=1), time.min, KST)
        self.assertIsNone(self.webhooks.claim(now=tomorrow.timestamp()))
        self.assertEqual(self.webhooks.deliveries(sub['id'], sub['token'])[0]['state'], 'canceled')

    def test_empty_summary_is_recorded_without_creating_a_delivery(self):
        sub = self.subscribe("daily_summary")
        self.assertEqual(run_once(self.schedules, Cache(), lambda *_: self.fail("summary must not fetch"), self.now, enabled=True), 0)
        self.assertTrue(self.schedules.already_handled(sub["id"], "daily_summary", self.day.isoformat()))
        self.assertEqual(self.webhooks.deliveries(sub["id"], sub["token"]), [])
        self.assertEqual(run_once(self.schedules, Cache(), lambda *_: self.fail("summary must not fetch"), self.now, enabled=True), 0)

    def test_unavailable_summary_is_not_recorded_as_empty(self):
        sub = self.subscribe("daily_summary")
        with patch("backend.scheduled_worker._history_summary", return_value=None):
            self.assertEqual(run_once(self.schedules, Cache(), lambda *_: self.fail("summary must not fetch"), self.now, enabled=True), 0)
        self.assertFalse(self.schedules.already_handled(sub["id"], "daily_summary", self.day.isoformat()))

    def test_summary_deferred_across_midnight_uses_original_day(self):
        sub = self.subscribe("daily_summary", clock="23:00")
        self.webhooks.update_filters(sub["id"], sub["token"], {"quietHours": {"start": "22:00", "end": "07:00"}})
        yesterday = self.day - timedelta(days=1)
        week = (yesterday - timedelta(days=yesterday.weekday())).isoformat()
        observed = datetime.combine(yesterday, time(21, 0), KST)
        lesson = {"date": yesterday.isoformat(), "grade": 2, "class": 3, "period": 1, "subject": "Math", "teacher": "Kim"}
        with patch.dict("os.environ", {"OPENCIGAN_SCHEDULER_ENABLED": "1"}):
            self.history.observe("2:Example School", week, [lesson], observed)
            self.history.observe("2:Example School", week, [{**lesson, "subject": "Science"}], observed + timedelta(minutes=10))
        self.assertEqual(run_once(self.schedules, Cache(), lambda *_: self.fail("summary must not fetch"), self.now, enabled=True), 1)
        delivery = self.webhooks.claim(now=self.now.timestamp())
        self.assertIn(yesterday.isoformat(), json.loads(delivery["body"])["content"])
        self.assertEqual(len(self.webhooks.deliveries(sub["id"], sub["token"])), 1)


if __name__ == "__main__":
    unittest.main()

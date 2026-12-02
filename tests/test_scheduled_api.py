import json
import os
import sqlite3
import tempfile
import unittest
from contextlib import closing
from pathlib import Path
from unittest.mock import Mock, patch

from backend.app import dispatch_request
from backend.webhook_store import WebhookStore


class ScheduledApiTests(unittest.TestCase):
    def setUp(self):
        root = Path.home() / "AppData" / "Local" / "Temp" if os.name == "nt" else None
        self.directory = tempfile.TemporaryDirectory(dir=root)
        self.addCleanup(self.directory.cleanup)
        self.store = WebhookStore(Path(self.directory.name) / "history.sqlite")
        self.subscription = self.store.create("2:Example", 2, 3, "https://discord.com/api/webhooks/123/secret")
        self.path = f"/api/v1/webhooks/{self.subscription['id']}/schedule"

    def request(self, method, payload=None, token=None):
        body = json.dumps(payload).encode() if payload is not None else None
        headers = {"Authorization": f"Bearer {token}"} if token else {}
        with patch("backend.app._webhook_store", return_value=self.store):
            return dispatch_request(method, self.path, "", request_body=body, request_headers=headers,
                                    shutter_instance=Mock(check=Mock(return_value=(True, 0))))

    def test_feature_is_disabled_by_default_without_creating_schedule_tables(self):
        with patch.dict(os.environ, {"OPENCIGAN_SCHEDULER_ENABLED": ""}):
            status, _, body = self.request("GET", token=self.subscription["token"])
        self.assertEqual((status, json.loads(body)["code"]), (503, "scheduler_disabled"))
        with closing(sqlite3.connect(self.store.path)) as db:
            self.assertIsNone(db.execute("SELECT 1 FROM sqlite_master WHERE name='scheduled_settings'").fetchone())

    def test_authenticated_schedule_roundtrip_without_sending(self):
        token = self.subscription["token"]
        payload = {"mode": "subject_prep", "time": "07:30", "subject": "체육"}
        with patch.dict(os.environ, {"OPENCIGAN_SCHEDULER_ENABLED": "1"}):
            self.assertEqual(self.request("GET", token="bad")[0], 401)
            self.assertEqual(json.loads(self.request("GET", token=token)[2]), {"schedule": None})
            self.assertEqual(self.request("PUT", {**payload, "time": "27:00"}, token)[0], 400)
            self.assertEqual(json.loads(self.request("PUT", payload, token)[2]), {"schedule": payload})
            self.assertEqual(json.loads(self.request("GET", token=token)[2]), {"schedule": payload})
            self.assertEqual(json.loads(self.request("DELETE", token=token)[2]), {"deleted": True})
            self.assertEqual(json.loads(self.request("GET", token=token)[2]), {"schedule": None})
            self.assertEqual(self.request("POST", token=token)[0], 405)
        self.assertEqual(self.store.deliveries(self.subscription["id"], token), [])

    def test_multiple_subjects_roundtrip_and_legacy_edits_cannot_erase_them(self):
        token = self.subscription['token']
        payload = {'mode': 'subject_prep', 'time': '07:30', 'subject': '체육', 'subjects': ['체육', '음악']}
        with patch.dict(os.environ, {'OPENCIGAN_SCHEDULER_ENABLED': '1'}):
            self.assertEqual(json.loads(self.request('PUT', payload, token)[2]), {'schedule': payload})
            self.assertEqual(json.loads(self.request('GET', token=token)[2]), {'schedule': payload})
            self.assertEqual(self.request('PUT', {k: v for k, v in payload.items() if k != 'subjects'}, token)[0], 400)
            self.assertEqual(json.loads(self.request('GET', token=token)[2]), {'schedule': payload})
            for invalid in ([], ['체육', '체육'], ['체육', ' '], ['음악'], ['체육'] * 11):
                self.assertEqual(self.request('PUT', {**payload, 'subjects': invalid}, token)[0], 400)
            self.assertEqual(self.request('PUT', {'mode': 'immediate', 'time': '07:30', 'subject': None, 'subjects': None}, token)[0], 200)
            self.assertEqual(self.request('PUT', {'mode': 'subject_prep', 'time': '07:30', 'subject': '수학'}, token)[0], 200)

    def test_subject_options_roundtrip_and_legacy_clients_cannot_erase_them(self):
        token = self.subscription['token']
        payload = {'mode': 'subject_prep', 'time': '07:30', 'subject': '체육', 'subjects': ['체육', '음악'],
                   'subjectOptions': [{'subject': '체육', 'time': '07:30', 'message': '{period}교시'},
                                      {'subject': '음악', 'time': '08:00', 'message': None}]}
        with patch.dict(os.environ, {'OPENCIGAN_SCHEDULER_ENABLED': '1'}):
            self.assertEqual(json.loads(self.request('PUT', payload, token)[2]), {'schedule': payload})
            self.assertEqual(json.loads(self.request('GET', token=token)[2]), {'schedule': payload})
            self.assertEqual(self.request('PUT', {k: v for k, v in payload.items() if k != 'subjectOptions'}, token)[0], 400)
            self.assertEqual(json.loads(self.request('GET', token=token)[2]), {'schedule': payload})
            self.assertEqual(self.request('PUT', {**payload, 'subjectOptions': None}, token)[0], 200)
            single = {**payload, 'subjects': ['체육'], 'subjectOptions': payload['subjectOptions'][:1]}
            self.assertEqual(json.loads(self.request('PUT', single, token)[2]), {'schedule': single})
            self.assertEqual(json.loads(self.request('GET', token=token)[2]), {'schedule': single})


if __name__ == "__main__":
    unittest.main()

import base64
import json
import tempfile
import unittest
from pathlib import Path

from backend.cloud_settings_routes import cloud_settings_api
from backend.cloud_settings_store import CloudSettingsStore


class CloudSettingsRoutesTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.store = CloudSettingsStore(Path(self.tmp.name) / 'cloud.db')
        self.auth = {'Authorization': 'Bearer ' + 'A' * 43}

    def call(self, method, payload=None, auth=None, query=''):
        body = json.dumps(payload).encode() if payload is not None else None
        status, headers, body = cloud_settings_api(method, query, body, auth or self.auth, 'test', {}, lambda _: 0, lambda: self.store)
        self.assertEqual(headers['Cache-Control'], 'no-store') if 'Cache-Control' in headers else None
        return status, json.loads(body)

    def test_round_trip_conflict_and_deletion(self):
        self.assertEqual(self.call('GET')[0], 404)
        body = {'revision': 0, 'ciphertext': base64.b64encode(b'ciphertext').decode()}
        self.assertEqual(self.call('PUT', body)[1]['revision'], 1)
        self.assertEqual(self.call('PUT', body)[0], 409)
        self.assertEqual(base64.b64decode(self.call('GET')[1]['ciphertext']), b'ciphertext')
        self.assertEqual(self.call('DELETE', {'revision': 1})[0], 200)
        self.assertEqual(self.call('GET')[0], 410)
        self.assertEqual(self.call('PUT', body)[0], 409)

    def test_isolation_and_invalid_requests(self):
        self.assertEqual(self.call('GET', auth={'Authorization': 'Bearer ' + 'B' * 43})[0], 404)
        self.assertEqual(self.call('PUT', {'revision': 0, 'ciphertext': '***'})[0], 400)
        self.assertEqual(self.call('GET', query='token=bad')[0], 400)
        self.assertEqual(self.call('GET', auth={'Authorization': 'none'})[0], 401)

    def test_delete_scrubs_ciphertext_from_database_pages(self):
        marker = b'ciphertext-marker-' * 200
        body = {'revision': 0, 'ciphertext': base64.b64encode(marker).decode()}
        self.assertEqual(self.call('PUT', body)[0], 200)
        self.assertIn(marker, Path(self.store.path).read_bytes())
        self.assertEqual(self.call('DELETE', {'revision': 1})[0], 200)
        self.assertNotIn(marker, Path(self.store.path).read_bytes())


if __name__ == '__main__':
    unittest.main()

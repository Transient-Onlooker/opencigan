"""Exercise the real JS crypto client and Python routes over isolated HTTP.

The integration suite runs after frontend dependencies are installed.
"""
import json
import os
import subprocess
import tempfile
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from backend.cloud_settings_routes import cloud_settings_api
from backend.cloud_settings_store import CloudSettingsStore


class CloudSettingsIntegrationTest(unittest.TestCase):
    def test_real_client_route_and_sqlite_round_trip(self):
        with tempfile.TemporaryDirectory() as temp:
            store = CloudSettingsStore(Path(temp) / 'cloud.db')

            class Handler(BaseHTTPRequestHandler):
                def log_message(self, *_args):
                    pass

                def handle_request(self):
                    body = self.rfile.read(int(self.headers.get('Content-Length', '0')))
                    status, headers, result = cloud_settings_api(
                        self.command, '', body, {'Authorization': self.headers.get('Authorization', '')},
                        'test', {'Cache-Control': 'no-store'}, lambda _: 0, lambda: store)
                    self.send_response(status)
                    for key, value in headers.items():
                        self.send_header(key, value)
                    self.end_headers()
                    self.wfile.write(result)

                do_GET = do_PUT = do_DELETE = handle_request

            server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
            worker = threading.Thread(target=server.serve_forever, daemon=True)
            worker.start()
            try:
                env = {**os.environ, 'OPENCIGAN_TEST_API': f'http://127.0.0.1:{server.server_port}'}
                node = 'node.exe' if os.name == 'nt' else 'node'
                result = subprocess.run([node, 'frontend/tests/cloud-settings-integration.mjs'], env=env, capture_output=True, text=True, timeout=30)
                self.assertEqual(result.returncode, 0, result.stderr)
                self.assertIn('integration passed', result.stdout)
            finally:
                server.shutdown()
                server.server_close()
                worker.join()


if __name__ == '__main__':
    unittest.main()

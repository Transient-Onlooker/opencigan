import hashlib
import hmac
import json
import socket
import subprocess
import threading
import unittest
from unittest.mock import Mock, patch
from datetime import datetime, timezone

import requests

from backend.webhook_delivery import _PinnedHTTPSConnection, _public_addresses, send_webhook, signature, validate_destination


class WebhookDeliveryTests(unittest.TestCase):
    def test_retry_after_http_date_is_bounded(self):
        now = datetime(2026, 11, 26, 12, 0, tzinfo=timezone.utc)
        for value, expected in (("Thu, 26 Nov 2026 12:01:30 GMT", 90),
                                ("Thu, 26 Nov 2026 14:00:00 GMT", 3600),
                                ("Thu, 26 Nov 2026 11:59:00 GMT", 0),
                                ("invalid", None)):
            with self.subTest(value=value), patch('backend.webhook_delivery.datetime') as clock:
                clock.now.return_value = now
                response = Mock(status_code=429, headers={"Retry-After": value})
                session = Mock()
                session.post.return_value = response
                context = Mock()
                context.__enter__ = Mock(return_value=session)
                context.__exit__ = Mock(return_value=False)
                result = send_webhook("https://discord.com/api/webhooks/123/token", b"{}", b"x" * 32, "id", lambda: context)
                self.assertEqual(result["retryAfter"], expected)
                response.close.assert_called_once()

    def test_destination_allowlist_rejects_tricks_and_redacts_secrets(self):
        self.assertEqual(validate_destination("https://discord.com/api/webhooks/123/token_ABC"), "discord")
        self.assertEqual(validate_destination("https://chat.googleapis.com/v1/spaces/abc/messages?key=K&token=T"), "google-chat")
        self.assertEqual(validate_destination("https://hooks.slack.com/services/T123/B123/secretABC"), "slack")
        for url in ("http://discord.com/api/webhooks/123/token", "https://discord.com.evil.test/api/webhooks/123/token",
                    "https://discord.com@127.0.0.1/api/webhooks/123/token", "https://discord.com:444/api/webhooks/123/token",
                    "https://discord.com/api/webhooks/123/token?secret=exposed", "https://chat.googleapis.com/v1/spaces/a/messages?secret=exposed",
                    "https://chat.googleapis.com/v1/spaces/a/messages?secret=exposed&token=T&key=K"):
            with self.subTest(url=url), self.assertRaises(ValueError) as error:
                validate_destination(url)
            self.assertNotIn("exposed", str(error.exception))

    def test_generic_delivery_rejects_non_public_and_mixed_dns_results(self):
        for url in ('https://127.0.0.1/hook', 'https://[::1]/hook', 'https://localhost/hook',
                    'https://example.com:444/hook', 'https://user@example.com/hook', 'https://example.com/hook#secret'):
            with self.subTest(url=url), self.assertRaises(ValueError):
                validate_destination(url)
        public = (socket.AF_INET, socket.SOCK_STREAM, 6, '', ('8.8.8.8', 443))
        for address in ('127.0.0.1', '10.0.0.1', '169.254.169.254', '224.0.0.1', '240.0.0.1'):
            answer = (socket.AF_INET, socket.SOCK_STREAM, 6, '', (address, 443))
            for answers in ([answer], [public, answer]):
                with self.subTest(address=address, mixed=len(answers) == 2), \
                     patch('backend.webhook_delivery.subprocess.run', return_value=Mock(stdout=json.dumps(answers))), \
                     patch('backend.webhook_delivery.socket.socket') as connect:
                    result = send_webhook('https://example.com/hook', b'{}', b'x' * 32, 'event')
                    self.assertFalse(result['delivered'])
                    connect.assert_not_called()
        for address in ('::1', 'fc00::1', 'fe80::1', 'ff02::1', '::ffff:127.0.0.1', '2002:0a00:0001::'):
            answer = (socket.AF_INET6, socket.SOCK_STREAM, 6, '', (address, 443, 0, 0))
            with self.subTest(ipv6=address), patch('backend.webhook_delivery.subprocess.run', return_value=Mock(stdout=json.dumps([answer]))), \
                 patch('backend.webhook_delivery.socket.socket') as connect:
                self.assertFalse(send_webhook('https://example.com/hook', b'{}', b'x' * 32, 'event')['delivered'])
                connect.assert_not_called()

    def test_generic_delivery_pins_validated_address_and_original_tls_hostname(self):
        address = (socket.AF_INET, socket.SOCK_STREAM, 6, '', ('8.8.8.8', 443))
        raw, wrapped = Mock(), Mock()
        context = Mock()
        context.wrap_socket.return_value = wrapped
        with patch('backend.webhook_delivery.socket.socket', return_value=raw), \
             patch('backend.webhook_delivery.ssl.create_default_context', return_value=context):
            connection = _PinnedHTTPSConnection('example.com', (address[0], address[1], address[2], address[4]))
            connection.connect()
        raw.connect.assert_called_once_with(('8.8.8.8', 443))
        context.wrap_socket.assert_called_once_with(raw, server_hostname='example.com')
        wrapped.settimeout.assert_called_once_with(5)

    def test_generic_delivery_keeps_host_and_does_not_follow_redirect(self):
        answer = (socket.AF_INET, socket.SOCK_STREAM, 6, '', ('8.8.8.8', 443))
        connection = Mock()
        connection.getresponse.return_value = Mock(status=302, getheader=Mock(return_value=''))
        with patch('backend.webhook_delivery.subprocess.run', return_value=Mock(stdout=json.dumps([answer]))) as resolve, \
             patch('backend.webhook_delivery._PinnedHTTPSConnection', return_value=connection) as pinned:
            result = send_webhook('https://example.com/hook?key=secret', b'{"text":"hello"}', b'x' * 32, 'event')
        self.assertEqual(resolve.call_args.args[0][-1], 'example.com')
        self.assertEqual(resolve.call_args.kwargs['timeout'], 3)
        pinned.assert_called_once_with('example.com', (answer[0], answer[1], answer[2], answer[4]))
        self.assertEqual(connection.request.call_args.args[:2], ('POST', '/hook?key=secret'))
        self.assertEqual(connection.request.call_args.kwargs['headers']['Host'], 'example.com')
        self.assertEqual(connection.request.call_args.kwargs['headers']['X-OpenCigan-Event-Id'], 'event')
        self.assertEqual(connection.request.call_args.kwargs['headers']['X-OpenCigan-Signature'], signature(b'x' * 32, b'{"text":"hello"}'))
        self.assertFalse(result['delivered'])
        self.assertFalse(result['retryable'])
        connection.close.assert_called_once()

    def test_generic_dns_timeout_does_not_connect(self):
        with patch('backend.webhook_delivery.subprocess.run', side_effect=subprocess.TimeoutExpired('dns', 3)), \
             patch('backend.webhook_delivery.socket.socket') as connect:
            for _ in range(3):
                result = send_webhook('https://example.com/hook', b'{}', b'x' * 32, 'event')
                self.assertFalse(result['delivered'])
            self.assertEqual(connect.call_count, 0)

    def test_generic_tries_next_validated_address_after_connect_failure(self):
        addresses = [(socket.AF_INET6, socket.SOCK_STREAM, 6, ('2606:4700:4700::1111', 443, 0, 0)),
                     (socket.AF_INET, socket.SOCK_STREAM, 6, ('8.8.8.8', 443))]
        first, second = Mock(), Mock()
        first.connect.side_effect = OSError('unreachable')
        second.getresponse.return_value = Mock(status=204, getheader=Mock(return_value=''))
        with patch('backend.webhook_delivery._public_addresses', return_value=addresses), \
             patch('backend.webhook_delivery._PinnedHTTPSConnection', side_effect=[first, second]) as pinned:
            result = send_webhook('https://example.com/hook', b'{}', b'x' * 32, 'event')
        self.assertTrue(result['delivered'])
        self.assertEqual(pinned.call_count, 2)
        first.request.assert_not_called()
        first.close.assert_called_once()
        second.request.assert_called_once()

    def test_generic_does_not_retry_an_address_after_request_failure(self):
        connection = Mock()
        connection.request.side_effect = OSError('connection lost')
        with patch('backend.webhook_delivery._public_addresses', return_value=[1, 2]), \
             patch('backend.webhook_delivery._PinnedHTTPSConnection', return_value=connection) as pinned:
            self.assertFalse(send_webhook('https://example.com/hook', b'{}', b'x' * 32, 'event')['delivered'])
        pinned.assert_called_once()

    def test_real_dns_subprocess_rejects_localhost(self):
        with self.assertRaises(ValueError):
            _public_addresses('localhost')

    def test_generic_overall_deadline_aborts_a_slow_response(self):
        answer = (socket.AF_INET, socket.SOCK_STREAM, 6, '', ('8.8.8.8', 443))
        released = threading.Event()
        connection = Mock()
        connection.abort.side_effect = released.set
        def slow_response():
            if released.wait(2):
                raise OSError('socket interrupted')
            raise AssertionError('deadline did not abort connection')
        connection.getresponse.side_effect = slow_response
        with patch('backend.webhook_delivery.subprocess.run', return_value=Mock(stdout=json.dumps([answer]))), \
             patch('backend.webhook_delivery._PinnedHTTPSConnection', return_value=connection), \
             patch('backend.webhook_delivery._GENERIC_TIMEOUT_SECONDS', 0.05):
            self.assertFalse(send_webhook('https://example.com/hook', b'{}', b'x' * 32, 'event')['delivered'])
        connection.abort.assert_called_once()
        connection.close.assert_called_once()

    def test_slack_destination_rejects_unsafe_urls(self):
        for url in ("http://hooks.slack.com/services/T/B/secret", "https://hooks.slack.com.evil.test/services/T/B/secret",
                    "https://hooks.slack.com@127.0.0.1/services/T/B/secret", "https://hooks.slack.com:444/services/T/B/secret",
                    "https://hooks.slack.com/services/T/B/secret?x=1", "https://hooks.slack.com/services/T/B/secret/extra",
                    "https://hooks.slack.com/services/T/B/%2fsecret"):
            with self.subTest(url=url), self.assertRaises(ValueError):
                validate_destination(url)

    def test_signed_delivery_and_retry_classification(self):
        secret, body = b"x" * 32, b'{"example":1}'
        self.assertEqual(signature(secret, body), "sha256=" + hmac.new(secret, body, hashlib.sha256).hexdigest())
        for status, retryable in ((204, False), (301, False), (400, False), (408, True), (429, True), (503, True)):
            response = Mock(status_code=status, headers={"Retry-After": "99999"})
            session = Mock()
            session.post.return_value = response
            context = Mock()
            context.__enter__ = Mock(return_value=session)
            context.__exit__ = Mock(return_value=False)
            result = send_webhook("https://discord.com/api/webhooks/123/token", body, secret, "event_1", lambda: context)
            self.assertEqual(result["delivered"], status == 204)
            self.assertEqual(result["retryable"], retryable)
            self.assertEqual(result["retryAfter"], 3600)
            self.assertFalse(session.trust_env)
            self.assertFalse(session.post.call_args.kwargs["allow_redirects"])
            self.assertEqual(session.post.call_args.kwargs["headers"]["X-OpenCigan-Signature"], signature(secret, body))
            response.close.assert_called_once()

    def test_network_failure_is_sanitized_and_retryable(self):
        session = Mock()
        session.post.side_effect = requests.ConnectionError("secret URL or other sensitive details")
        context = Mock()
        context.__enter__ = Mock(return_value=session)
        context.__exit__ = Mock(return_value=False)
        result = send_webhook("https://discord.com/api/webhooks/123/token", b"{}", b"x" * 32, "id", lambda: context)
        self.assertEqual(result, {"delivered": False, "retryable": True, "status": None, "retryAfter": None})

    def test_retry_after_fractional_seconds_are_rounded_up_and_bounded(self):
        for value, expected in (("1.5", 2), ("60.01", 61), ("0.1", 1), ("99999.0", 3600),
                                ("-1", None), ("nan", None), ("1e3", None), ("１", None), ("1.1234567", None)):
            with self.subTest(value=value):
                response = Mock(status_code=429, headers={"Retry-After": value})
                session = Mock()
                session.post.return_value = response
                context = Mock()
                context.__enter__ = Mock(return_value=session)
                context.__exit__ = Mock(return_value=False)
                result = send_webhook("https://discord.com/api/webhooks/123/token", b"{}", b"x" * 32, "id", lambda: context)
                self.assertEqual(result["retryAfter"], expected)
                response.close.assert_called_once()

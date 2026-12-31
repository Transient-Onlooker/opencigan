"""Bounded, signed delivery primitives for supported webhook providers."""

import hashlib
import hmac
import http.client
import ipaddress
import json
import math
import re
import socket
import ssl
import subprocess
import sys
import threading
import time
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from urllib.parse import parse_qs, quote, urlsplit

import requests

_DNS_SLOTS = threading.BoundedSemaphore(2)
_DNS_TIMEOUT_SECONDS = 3
_GENERIC_TIMEOUT_SECONDS = 12
_DNS_SCRIPT = 'import json,socket,sys; print(json.dumps(socket.getaddrinfo(sys.argv[1],443,type=socket.SOCK_STREAM)))'


def validate_destination(url):
    if not isinstance(url, str) or len(url) > 2048 or any(c.isspace() or ord(c) < 32 for c in url):
        raise ValueError("invalid webhook URL")
    try:
        parts = urlsplit(url)
        if parts.scheme != "https" or parts.username is not None or parts.password is not None or parts.port not in (None, 443) or parts.fragment:
            raise ValueError("invalid webhook URL")
    except ValueError:
        raise ValueError("invalid webhook URL") from None
    if parts.hostname in ("discord.com", "discordapp.com"):
        if not re.fullmatch(r"/api/webhooks/[0-9]{1,30}/[A-Za-z0-9_-]{1,200}", parts.path) or parts.query:
            raise ValueError("invalid Discord webhook URL")
        return "discord"
    if parts.hostname == "hooks.slack.com":
        if not re.fullmatch(r"/services/[A-Za-z0-9]{1,128}/[A-Za-z0-9]{1,128}/[A-Za-z0-9]{1,256}", parts.path) or parts.query:
            raise ValueError("invalid Slack webhook URL")
        return "slack"
    if parts.hostname == "chat.googleapis.com":
        try:
            query = parse_qs(parts.query, keep_blank_values=True, strict_parsing=True)
        except ValueError:
            raise ValueError("invalid Google Chat webhook URL") from None
        if not re.fullmatch(r"/v1/spaces/[A-Za-z0-9_-]{1,128}/messages", parts.path) or set(query) != {"key", "token"} or any(len(values) != 1 or not values[0] for values in query.values()):
            raise ValueError("invalid Google Chat webhook URL")
        return "google-chat"
    if parts.hostname and any(parts.hostname.startswith(known + '.') for known in ('discord.com', 'discordapp.com', 'hooks.slack.com', 'chat.googleapis.com')):
        raise ValueError("invalid webhook host")
    try:
        host = parts.hostname.encode('idna').decode('ascii')
    except (AttributeError, UnicodeError):
        raise ValueError("invalid webhook hostname") from None
    try:
        ipaddress.ip_address(host)
    except ValueError:
        if (len(host) > 253 or '.' not in host or any(not re.fullmatch(r'[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?', label, re.ASCII) for label in host.split('.'))):
            raise ValueError("invalid webhook hostname") from None
        return "generic"
    raise ValueError("IP addresses are not supported")


def _public_addresses(host):
    if not _DNS_SLOTS.acquire(blocking=False):
        raise TimeoutError("webhook DNS capacity exhausted")
    try:
        completed = subprocess.run([sys.executable, '-I', '-c', _DNS_SCRIPT, host], capture_output=True,
                                   text=True, timeout=_DNS_TIMEOUT_SECONDS, check=True,
                                   creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
        if len(completed.stdout) > 32768:
            raise ValueError("webhook DNS response too large")
        addresses = json.loads(completed.stdout)
    except (subprocess.SubprocessError, json.JSONDecodeError):
        raise OSError("webhook DNS failed") from None
    finally:
        _DNS_SLOTS.release()
    if not isinstance(addresses, list):
        raise ValueError("invalid webhook DNS response")
    if len(addresses) > 64:
        raise ValueError("too many webhook addresses")
    result = []
    for family, socktype, proto, _, address in addresses:
        if family not in (socket.AF_INET, socket.AF_INET6) or '%' in address[0]:
            raise ValueError("invalid webhook address")
        ip = ipaddress.ip_address(address[0])
        if getattr(ip, 'ipv4_mapped', None) is not None:
            ip = ip.ipv4_mapped
        if (not ip.is_global or ip.is_multicast or ip.is_reserved or ip.is_loopback or ip.is_link_local
                or getattr(ip, 'sixtofour', None) is not None or getattr(ip, 'teredo', None) is not None):
            raise ValueError("non-public webhook address")
        result.append((family, socktype, proto, tuple(address)))
    if not result:
        raise ValueError("no webhook address")
    return result


class _PinnedHTTPSConnection(http.client.HTTPSConnection):
    def __init__(self, host, address):
        super().__init__(host, port=443, timeout=3, context=ssl.create_default_context())
        self.address = address

    def connect(self):
        family, socktype, proto, address = self.address
        raw = socket.socket(family, socktype, proto)
        try:
            self.sock = raw
            raw.settimeout(3)
            raw.connect(address)
            self.sock = self._context.wrap_socket(raw, server_hostname=self.host)
            self.sock.settimeout(5)
        except BaseException:
            raw.close()
            raise

    def abort(self):
        sock = self.sock
        if sock is not None:
            try:
                sock.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass
            sock.close()


def _send_generic(url, body, headers):
    parts = urlsplit(url)
    host = parts.hostname.encode('idna').decode('ascii')
    try:
        addresses = _public_addresses(host)
        target = quote(parts.path or '/', safe="/%:@!$&'()*+,;=-._~")
        if parts.query:
            target += '?' + quote(parts.query, safe="/%?:@!$&'()*+,;=-._~")
        deadline = time.monotonic() + _GENERIC_TIMEOUT_SECONDS
        for address in addresses:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                break
            connection = _PinnedHTTPSConnection(host, address)
            watchdog = threading.Timer(remaining, connection.abort)
            watchdog.daemon = True
            watchdog.start()
            try:
                try:
                    connection.connect()
                except (OSError, http.client.HTTPException, ssl.SSLError):
                    continue
                if time.monotonic() >= deadline:
                    break
                connection.request('POST', target, body=body, headers={**headers, 'Host': host})
                response = connection.getresponse()
                return response.status, response.getheader('Retry-After', '')
            finally:
                watchdog.cancel()
                connection.close()
        return None, ''
    except (ValueError, OSError, http.client.HTTPException, ssl.SSLError):
        return None, ''


def signature(secret, body):
    if not isinstance(secret, bytes) or len(secret) < 32 or not isinstance(body, bytes):
        raise ValueError("invalid signature input")
    return "sha256=" + hmac.new(secret, body, hashlib.sha256).hexdigest()


def send_webhook(url, body, secret, event_id, session_factory=requests.Session):
    provider = validate_destination(url)
    if not isinstance(event_id, str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,128}", event_id):
        raise ValueError("invalid event ID")
    if not isinstance(body, bytes) or len(body) > 65536:
        raise ValueError("invalid webhook body")
    headers = {"Content-Type": "application/json", "X-OpenCigan-Event-Id": event_id,
               "X-OpenCigan-Signature": signature(secret, body)}
    if provider == 'generic':
        status, retry_after = _send_generic(url, body, headers)
        if status is None:
            return {"delivered": False, "retryable": True, "status": None, "retryAfter": None}
    else:
        with session_factory() as session:
            session.trust_env = False
            try:
                response = session.post(url, data=body, headers=headers, timeout=(3, 5), allow_redirects=False, stream=True)
                status = response.status_code
                retry_after = response.headers.get("Retry-After", "")
                response.close()
            except requests.RequestException:
                return {"delivered": False, "retryable": True, "status": None, "retryAfter": None}
    delay = None
    if isinstance(retry_after, str) and len(retry_after) <= 12 and re.fullmatch(r"[0-9]{1,6}(?:\.[0-9]{1,6})?", retry_after, re.ASCII):
        delay = min(math.ceil(float(retry_after)), 3600)
    elif isinstance(retry_after, str) and len(retry_after) <= 64:
        try:
            parsed = parsedate_to_datetime(retry_after)
            if parsed.tzinfo is not None:
                delay = min(3600, max(0, math.ceil((parsed - datetime.now(timezone.utc)).total_seconds())))
        except (TypeError, ValueError, OverflowError):
            pass
    return {"delivered": 200 <= status < 300, "retryable": status in (408, 429) or status >= 500,
            "status": status, "retryAfter": delay}

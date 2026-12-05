"""Opt-in encrypted settings document endpoint."""
import base64
import binascii
import json
import sqlite3

from backend.cloud_settings_store import CloudSettingsConflict, MAX_CIPHERTEXT_BYTES
from backend.http_core import json_response

MAX_BODY_BYTES = 132000


def cloud_settings_api(method, query, body, request_headers, client, headers, rate_allowed, store_factory):
    def respond(status, code, **extra):
        return json_response(status, headers, {'code': code, **extra})

    if query:
        return respond(400, 'invalid_request')
    if client:
        retry = rate_allowed(('cloud-settings', client))
        if retry:
            headers['Retry-After'] = str(retry)
            return respond(429, 'rate_limited')
    authorization = (request_headers or {}).get('Authorization', '')
    if not authorization.startswith('Bearer '):
        return respond(401, 'unauthorized')
    capability = authorization[7:]
    if len(body or b'') > MAX_BODY_BYTES:
        return respond(413, 'payload_too_large')
    try:
        store = store_factory()
        if store is None:
            return respond(503, 'cloud_settings_disabled')
        if method in ('GET', 'HEAD'):
            doc = store.get(capability)
            if doc is None:
                return respond(404, 'not_found')
            if doc['deleted']:
                return respond(410, 'deleted')
            return respond(200, 'ok', revision=doc['revision'], updatedAt=doc['updated_at'], ciphertext=base64.b64encode(doc['ciphertext']).decode('ascii'))
        if method not in ('PUT', 'DELETE'):
            return respond(405, 'method_not_allowed')
        payload = json.loads(body or b'')
        if not isinstance(payload, dict):
            raise ValueError('invalid payload')
        if method == 'DELETE' and set(payload) == {'revision'}:
            store.delete(capability, payload['revision'])
            return respond(200, 'deleted')
        if method != 'PUT' or set(payload) != {'revision', 'ciphertext'} or not isinstance(payload['ciphertext'], str):
            raise ValueError('invalid payload')
        encrypted = base64.b64decode(payload['ciphertext'], validate=True)
        if len(encrypted) > MAX_CIPHERTEXT_BYTES:
            return respond(413, 'payload_too_large')
        result = store.put(capability, encrypted, payload['revision'])
        return respond(200, 'ok', revision=result['revision'], updatedAt=result['updated_at'])
    except CloudSettingsConflict:
        return respond(409, 'conflict')
    except (ValueError, TypeError, UnicodeDecodeError, binascii.Error):
        return respond(400, 'invalid_request')
    except (sqlite3.Error, OSError, OverflowError):
        return respond(503, 'storage_unavailable')

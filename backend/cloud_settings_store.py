"""Isolated storage for encrypted, explicitly shared settings documents.

The caller authenticates with a randomly generated capability; only its hash is
stored. Payloads are opaque ciphertext, never plaintext settings.
"""
import hashlib
import os
import re
import sqlite3
import time
from contextlib import closing

_CAPABILITY = re.compile(r"^[A-Za-z0-9_-]{43}$")
MAX_CIPHERTEXT_BYTES = 96 * 1024
MAX_DOCUMENTS = 10000


class CloudSettingsConflict(Exception):
    pass


class CloudSettingsStore:
    def __init__(self, path):
        self.path = os.fspath(path)
        if self.path == ':memory:':
            raise ValueError('persistent storage required')
        try:
            fd = os.open(self.path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
        except FileExistsError:
            pass
        else:
            os.close(fd)
        with closing(self._connect()) as db, db:
            db.execute('CREATE TABLE IF NOT EXISTS settings (key_hash BLOB PRIMARY KEY, revision INTEGER NOT NULL, ciphertext BLOB, updated_at INTEGER NOT NULL)')

    def _connect(self):
        db = sqlite3.connect(self.path, timeout=5)
        # Overwritten payload bytes must not remain in SQLite free space.
        # Snapshots and filesystem copies have their own retention policy.
        db.execute('PRAGMA secure_delete=ON')
        return db

    @staticmethod
    def _key(capability):
        if not isinstance(capability, str) or not _CAPABILITY.fullmatch(capability):
            raise ValueError('invalid capability')
        return hashlib.sha256(capability.encode('ascii')).digest()

    def get(self, capability):
        with closing(self._connect()) as db, db:
            row = db.execute('SELECT revision, ciphertext, updated_at FROM settings WHERE key_hash = ?', (self._key(capability),)).fetchone()
        return None if row is None else {'revision': row[0], 'ciphertext': row[1], 'updated_at': row[2], 'deleted': row[1] is None}

    def put(self, capability, ciphertext, expected_revision):
        key = self._key(capability)
        if not isinstance(ciphertext, bytes) or not 1 <= len(ciphertext) <= MAX_CIPHERTEXT_BYTES:
            raise ValueError('invalid ciphertext size')
        if type(expected_revision) is not int or expected_revision < 0:
            raise ValueError('invalid revision')
        with closing(self._connect()) as db, db:
            db.execute('BEGIN IMMEDIATE')
            row = db.execute('SELECT revision FROM settings WHERE key_hash = ?', (key,)).fetchone()
            if (row[0] if row else 0) != expected_revision:
                raise CloudSettingsConflict()
            if row is not None and db.execute('SELECT ciphertext IS NULL FROM settings WHERE key_hash = ?', (key,)).fetchone()[0]:
                raise CloudSettingsConflict()
            if row is None and db.execute('SELECT COUNT(*) FROM settings').fetchone()[0] >= MAX_DOCUMENTS:
                raise OverflowError('storage full')
            revision, now = expected_revision + 1, int(time.time())
            db.execute('INSERT INTO settings VALUES (?, ?, ?, ?) ON CONFLICT(key_hash) DO UPDATE SET revision=excluded.revision, ciphertext=excluded.ciphertext, updated_at=excluded.updated_at', (key, revision, ciphertext, now))
        return {'revision': revision, 'updated_at': now}

    def delete(self, capability, expected_revision):
        key = self._key(capability)
        if type(expected_revision) is not int or expected_revision < 1:
            raise ValueError('invalid revision')
        with closing(self._connect()) as db, db:
            db.execute('BEGIN IMMEDIATE')
            cursor = db.execute('UPDATE settings SET ciphertext = NULL, revision = revision + 1, updated_at = ? WHERE key_hash = ? AND revision = ? AND ciphertext IS NOT NULL', (int(time.time()), key, expected_revision))
            if cursor.rowcount != 1:
                raise CloudSettingsConflict()

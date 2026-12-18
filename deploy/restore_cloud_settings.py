"""Create a recovery copy while retaining deletion markers and revision fences.

This never modifies either source or switches an operating service. Both inputs
must be readable: a missing current DB means deletion markers cannot be proven.
"""
import argparse
import os
import sqlite3
from contextlib import closing
from pathlib import Path


def readonly(path):
    return sqlite3.connect(Path(path).resolve(strict=True).as_uri() + '?mode=ro', uri=True)


def prepare_restore(backup, current, destination):
    destination = Path(destination)
    fd = os.open(destination, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    os.close(fd)
    try:
        with closing(readonly(backup)) as source, closing(readonly(current)) as live, closing(sqlite3.connect(destination)) as target:
            if source.execute('PRAGMA integrity_check').fetchone()[0] != 'ok' or live.execute('PRAGMA integrity_check').fetchone()[0] != 'ok':
                raise ValueError('source integrity check failed')
            source.backup(target)
            target.execute('PRAGMA secure_delete=ON')
            target.execute('BEGIN IMMEDIATE')
            # A pre-recovery client may have observed any revision from either
            # source. Advance every recovered revision beyond both histories.
            target.execute('UPDATE settings SET revision = revision + 1')
            for key_hash, revision, ciphertext, updated_at in live.execute('SELECT key_hash, revision, ciphertext, updated_at FROM settings'):
                target.execute('''INSERT INTO settings (key_hash, revision, ciphertext, updated_at)
                    VALUES (?, ?, ?, ?)
                    ON CONFLICT(key_hash) DO UPDATE SET
                        ciphertext = CASE WHEN settings.ciphertext IS NULL OR excluded.ciphertext IS NULL
                            THEN NULL ELSE settings.ciphertext END,
                        revision = max(settings.revision, excluded.revision),
                        updated_at = CASE WHEN settings.ciphertext IS NULL OR excluded.ciphertext IS NULL
                            THEN max(settings.updated_at, excluded.updated_at) ELSE settings.updated_at END''',
                    (key_hash, revision + 1, ciphertext, updated_at))
            target.commit()
            if target.execute('PRAGMA integrity_check').fetchone()[0] != 'ok':
                raise ValueError('recovery copy integrity check failed')
    except BaseException:
        destination.unlink(missing_ok=True)
        raise


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--backup', required=True)
    parser.add_argument('--current', required=True)
    parser.add_argument('--output', required=True)
    args = parser.parse_args()
    prepare_restore(args.backup, args.current, args.output)
    print('Recovery copy prepared and checked; no service was changed.')

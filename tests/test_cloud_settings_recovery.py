import sqlite3
import tempfile
import unittest
from contextlib import closing
from pathlib import Path

from backend.cloud_settings_store import CloudSettingsConflict, CloudSettingsStore
from deploy.restore_cloud_settings import prepare_restore


class CloudSettingsRecoveryTest(unittest.TestCase):
    def test_recovery_keeps_current_deletion_and_does_not_touch_inputs(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            live = CloudSettingsStore(root / 'current.db')
            key = 'A' * 43
            live.put(key, b'encrypted', 0)
            with closing(sqlite3.connect(live.path)) as source, closing(sqlite3.connect(root / 'backup.db')) as backup:
                source.backup(backup)
            live.delete(key, 1)
            prepare_restore(root / 'backup.db', live.path, root / 'recovered.db')
            recovered = CloudSettingsStore(root / 'recovered.db')
            self.assertTrue(recovered.get(key)['deleted'])
            with self.assertRaises(CloudSettingsConflict):
                recovered.put(key, b'stale', 1)
            self.assertTrue(live.get(key)['deleted'])
            self.assertEqual(CloudSettingsStore(root / 'backup.db').get(key)['ciphertext'], b'encrypted')
            with self.assertRaises(FileExistsError):
                prepare_restore(root / 'backup.db', live.path, root / 'recovered.db')

    def test_missing_current_refuses_recovery_and_removes_output(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            CloudSettingsStore(root / 'backup.db')
            with self.assertRaises(FileNotFoundError):
                prepare_restore(root / 'backup.db', root / 'missing.db', root / 'recovered.db')
            self.assertFalse((root / 'recovered.db').exists())


if __name__ == '__main__':
    unittest.main()

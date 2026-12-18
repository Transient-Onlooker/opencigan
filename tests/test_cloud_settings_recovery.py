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

    def test_restore_fences_stale_revisions_and_keeps_new_documents(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            live = CloudSettingsStore(root / 'current.db')
            key, new_key = 'A' * 43, 'B' * 43
            live.put(key, b'backup version', 0)
            with closing(sqlite3.connect(live.path)) as source, closing(sqlite3.connect(root / 'backup.db')) as backup:
                source.backup(backup)
            live.put(key, b'newer version', 1)
            live.put(key, b'latest version', 2)
            live.put(new_key, b'created after backup', 0)

            prepare_restore(root / 'backup.db', live.path, root / 'recovered.db')
            recovered = CloudSettingsStore(root / 'recovered.db')
            self.assertEqual(recovered.get(key)['ciphertext'], b'backup version')
            self.assertEqual(recovered.get(key)['revision'], 4)
            self.assertEqual(recovered.get(new_key)['ciphertext'], b'created after backup')
            self.assertEqual(recovered.get(new_key)['revision'], 2)
            for previous_revision in (1, 2, 3):
                with self.subTest(previous_revision=previous_revision):
                    with self.assertRaises(CloudSettingsConflict):
                        recovered.put(key, b'stale', previous_revision)
                    with self.assertRaises(CloudSettingsConflict):
                        recovered.delete(key, previous_revision)
            with self.assertRaises(CloudSettingsConflict):
                recovered.put(new_key, b'stale', 1)
            self.assertEqual(recovered.put(key, b'confirmed update', 4)['revision'], 5)
            self.assertEqual(live.get(key)['revision'], 3)
            self.assertEqual(CloudSettingsStore(root / 'backup.db').get(key)['revision'], 1)

    def test_backup_deletion_cannot_be_resurrected_by_live_document(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            key = 'A' * 43
            live = CloudSettingsStore(root / 'current.db')
            backup = CloudSettingsStore(root / 'backup.db')
            live.put(key, b'old live copy', 0)
            backup.put(key, b'backup copy', 0)
            backup.delete(key, 1)
            prepare_restore(backup.path, live.path, root / 'recovered.db')
            recovered = CloudSettingsStore(root / 'recovered.db')
            self.assertTrue(recovered.get(key)['deleted'])
            self.assertEqual(recovered.get(key)['revision'], 3)


if __name__ == '__main__':
    unittest.main()

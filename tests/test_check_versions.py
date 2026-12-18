import io
import json
import unittest
from contextlib import redirect_stdout
from unittest.mock import MagicMock, patch

from tools import check_versions as versions


class VersionChecks(unittest.TestCase):
    def execute_pi_probe(self, name, *, mismatched=False, link=True):
        # Execute the same script sent over SSH, with an isolated fake filesystem
        # and systemd state. A name alone is never enough to report a release.
        release = MagicMock()
        release.name = name
        current = MagicMock()
        current.resolve.return_value = release
        current.is_symlink.return_value = link
        current.lstat.return_value.st_mtime = 0
        stdout = io.StringIO()
        with patch('pathlib.Path') as path, patch('subprocess.run'), \
                patch('subprocess.check_output', return_value='123\n'), redirect_stdout(stdout):
            path.home.return_value.__truediv__.return_value = current
            path.return_value.resolve.return_value = MagicMock() if mismatched else release
            exec(versions.PI, {})
        return json.loads(stdout.getvalue())

    def test_pi_accepts_current_candidate_and_legacy_release_names(self):
        for name, sha in [('candidate-2907de7', '2907de7'), ('candidate-' + 'a' * 40, 'a' * 40),
                          ('release-pr535-bcdef01.1', 'bcdef01')]:
            with self.subTest(name=name):
                self.assertEqual(self.execute_pi_probe(name), [sha, '1970-01-01T00:00:00+00:00'])

    def test_pi_rejects_unrecognized_names_and_inconsistent_service_paths(self):
        for name in ('candidate-not-a-sha', 'candidate-abc123', 'candidate-abcdef0.unexpected',
                     'unverified-abcdef0'):
            with self.subTest(name=name), self.assertRaisesRegex(RuntimeError, 'unknown release'):
                self.execute_pi_probe(name)
        with self.assertRaisesRegex(RuntimeError, 'service mismatch'):
            self.execute_pi_probe('candidate-2907de7', mismatched=True)
        with self.assertRaisesRegex(RuntimeError, 'unknown release'):
            self.execute_pi_probe('candidate-2907de7', link=False)

    def test_unknown_does_not_leak_cli_output_or_compare_a_branch(self):
        with patch.object(versions, 'run') as run:
            result = versions.compare(lambda: ('private-value', 'now'), 'main', ['backend'])
            self.assertEqual(result, {'status': 'unknown'})
            run.assert_not_called()

    def test_split_traffic_cannot_be_reported_as_one_commit(self):
        with patch.object(versions, 'wrangler', return_value=[
            {'created_on': '2026-01-01', 'versions': [{'percentage': 50}, {'percentage': 50}]}
        ]):
            self.assertEqual(versions.compare(versions.worker, 'main', []), {'status': 'unknown'})

    def test_different_commit_only_counts_if_component_changed(self):
        for diff, expected in [('', 'match'), ('backend/app.py', 'different')]:
            with patch.object(versions, 'run', side_effect=['a' * 40, diff]) as run:
                result = versions.compare(lambda: ('a' * 7, 'now'), 'b' * 40, ['backend'])
                self.assertEqual(result['status'], expected)
                run.assert_called_with('git', 'diff', '--name-only', 'a' * 40, 'b' * 40, '--', 'backend')

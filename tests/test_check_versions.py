import unittest
from unittest.mock import patch

from tools import check_versions as versions


class VersionChecks(unittest.TestCase):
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

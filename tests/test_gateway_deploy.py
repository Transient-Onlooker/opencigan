import importlib.util
from pathlib import Path
import unittest
from unittest.mock import patch
import yaml

spec = importlib.util.spec_from_file_location('gateway_deploy', Path(__file__).resolve().parents[1] / 'cloudflare-gateway/deploy.py')
gateway = importlib.util.module_from_spec(spec)
spec.loader.exec_module(gateway)

OLD = '11111111-1111-1111-1111-111111111111'
NEW = '22222222-2222-2222-2222-222222222222'
SHA = 'a' * 40
TREE = 'b' * 40


def snapshot():
    bindings = [{'name': 'PRIVATE_API', 'type': 'vpc_service', 'service_id': 'private'},
                {'name': 'PROXY_IP_SIGNING_KEY', 'type': 'secret_text'},
                {'name': 'ALLOWED_ORIGINS', 'type': 'plain_text', 'text': 'https://example.test'}]
    for index, name in enumerate(('SEARCH_RATE', 'GENERAL_RATE', 'TIMETABLE_RATE', 'CALENDAR_RATE',
                                  'MEAL_RATE', 'ADMIN_RATE', 'WEBHOOK_RATE', 'SUGGESTION_RATE')):
        bindings.append({'name': name, 'type': 'ratelimit', 'namespace_id': str(index),
                         'simple': {'limit': 20, 'period': 60}})
    return {'resources': {'bindings': bindings, 'script_runtime': {'compatibility_date': '2026-11-16'}}}


def candidate():
    value = snapshot()
    value['annotations'] = {'workers/tag': TREE, 'workers/message': 'git=' + SHA + ' run=123-1'}
    return value


class GatewayDeployTests(unittest.TestCase):
    def test_each_wrangler_phase_has_a_deadline(self):
        for phase, seconds in gateway.COMMAND_TIMEOUT.items():
            with self.subTest(phase=phase), patch.object(
                gateway.subprocess, 'check_output',
                side_effect=gateway.subprocess.TimeoutExpired(['wrangler'], seconds),
            ) as execute:
                with self.assertRaisesRegex(gateway.PhaseTimeout, phase + ' timed out'):
                    gateway.run('example', phase=phase)
                execute.assert_called_once_with(['wrangler', 'example'], text=True, timeout=seconds)

    def test_timed_out_switch_checks_actual_version_before_writing_again(self):
        unknown = '33333333-3333-3333-3333-333333333333'
        for active in (OLD, NEW, unknown, None):
            with self.subTest(active=active), \
                 patch.object(gateway, 'active_version', side_effect=[OLD, OLD]), \
                 patch.object(gateway, 'version', side_effect=[snapshot(), candidate()]), \
                 patch.dict(gateway.os.environ, {'GITHUB_REPOSITORY': 'owner/repo'}), \
                 patch.object(gateway.subprocess, 'check_output', return_value=SHA), \
                 patch.object(gateway, 'representative_with_retry', return_value=None), \
                 patch.object(gateway, 'healthy') as health, \
                 patch.object(gateway, 'wait_active', side_effect=[RuntimeError('not converged'), None]) as observe, \
                 patch.object(gateway, 'active_with_retry', **(
                     {'return_value': active} if active else {'side_effect': RuntimeError('cannot safely determine')}
                 )), \
                 patch.object(gateway, 'check_http'), \
                 patch.object(gateway, 'run', side_effect=['Worker Version ID: ' + NEW,
                     gateway.PhaseTimeout('switch timed out'), gateway.PhaseTimeout('rollback timed out')]) as run:
                with self.assertRaises(RuntimeError):
                    gateway.deploy(SHA, TREE, '123-1')
                self.assertEqual([call.kwargs['phase'] for call in run.call_args_list],
                                 ['upload', 'switch', 'rollback'] if active == NEW else ['upload', 'switch'])
                self.assertEqual([call.args[0] for call in observe.call_args_list],
                                 [NEW, OLD] if active == NEW else [NEW])
                health.assert_not_called()

    def test_representative_checks_only_run_when_configured_and_validate_payloads(self):
        from types import SimpleNamespace
        with patch.dict(gateway.os.environ, {'OPENCIGAN_DEPLOY_PROBE_SCHOOL': ''}):
            self.assertIsNone(gateway.representative_health())
        responses = [SimpleNamespace(returncode=0, stdout='{"schools":[{"id":"1:Example","name":"Example","region":"Region"}]}\n200'),
                     SimpleNamespace(returncode=0, stdout='{"schoolId":"1:Example","records":[]}\n200'),
                     SimpleNamespace(returncode=0, stdout='BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n\n200')]
        with patch.dict(gateway.os.environ, {'OPENCIGAN_DEPLOY_PROBE_SCHOOL': '1:Example'}), \
                patch.object(gateway.subprocess, 'run', side_effect=responses) as run:
            self.assertTrue(gateway.representative_health())
            self.assertIn('week=', run.call_args_list[1].args[0][-1])
            self.assertIn('/api/v1/timetable.ics?', run.call_args_list[2].args[0][-1])

    def test_representative_checks_reject_mismatched_school_ids(self):
        from types import SimpleNamespace
        valid = [SimpleNamespace(returncode=0, stdout='{"schools":[{"id":"1:Example","name":"Example","region":"Region"}]}\n200'),
                 SimpleNamespace(returncode=0, stdout='{"schoolId":"1:Example","records":[]}\n200'),
                 SimpleNamespace(returncode=0, stdout='BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n\n200')]
        mismatches = [SimpleNamespace(returncode=0, stdout='{"schools":[{"id":"1:Other","name":"Example","region":"Region"}]}\n200'),
                      SimpleNamespace(returncode=0, stdout='{"schoolId":"1:Other","records":[]}\n200')]
        for index, mismatch in enumerate(mismatches):
            responses = valid[:index] + [mismatch]
            with self.subTest(response=index), \
                    patch.dict(gateway.os.environ, {'OPENCIGAN_DEPLOY_PROBE_SCHOOL': '1:Example'}), \
                    patch.object(gateway.subprocess, 'run', side_effect=responses):
                with self.assertRaisesRegex(ValueError, 'representative'):
                    gateway.representative_health()

    def test_representative_transport_error_does_not_expose_request_url(self):
        import traceback
        url = 'https://opencigan.mcv.kr/api/v1/schools?q=Example%20School'
        failures = [gateway.subprocess.TimeoutExpired(['curl', url], 20), OSError('failed', url)]
        for failure in failures:
            with self.subTest(failure=type(failure).__name__), \
                    patch.dict(gateway.os.environ, {'OPENCIGAN_DEPLOY_PROBE_SCHOOL': '1:Example School'}), \
                    patch.object(gateway.subprocess, 'run', side_effect=failure):
                with self.assertRaisesRegex(ValueError, 'representative lookup request failed') as caught:
                    gateway.representative_health()
                rendered = ''.join(traceback.format_exception(caught.exception))
                self.assertNotIn(url, rendered)
                self.assertNotIn('Example School', rendered)

    def test_unhealthy_baseline_does_not_cause_candidate_rollback(self):
        with patch.object(gateway, 'active_version', side_effect=[OLD, OLD, NEW, NEW]), \
             patch.object(gateway, 'version', side_effect=[snapshot(), candidate()]), \
             patch.object(gateway, 'run', return_value='Worker Version ID: ' + NEW) as run, \
             patch.dict(gateway.os.environ, {'GITHUB_REPOSITORY': 'owner/repo'}), \
             patch.object(gateway.subprocess, 'check_output', return_value=SHA), \
             patch.object(gateway, 'healthy'), \
             patch.object(gateway, 'representative_with_retry', side_effect=ValueError('private sample')) as sample, \
             patch('builtins.print') as output:
            gateway.deploy(SHA, TREE, '123-1')
            sample.assert_called_once()
            self.assertFalse(any(call.args[:3] == ('versions', 'deploy', OLD + '@100') for call in run.call_args_list))
            output.assert_any_call('representative_probe baseline=failed')
            output.assert_any_call('representative_probe candidate=skipped_failed')
            self.assertNotIn('private sample', str(output.call_args_list))

    def test_healthy_baseline_with_failed_candidate_rolls_back(self):
        with patch.object(gateway, 'active_version', side_effect=[OLD, OLD, NEW, NEW, OLD]), \
             patch.object(gateway, 'version', side_effect=[snapshot(), candidate()]), \
             patch.object(gateway, 'run', return_value='Worker Version ID: ' + NEW) as run, \
             patch.dict(gateway.os.environ, {'GITHUB_REPOSITORY': 'owner/repo'}), \
             patch.object(gateway.subprocess, 'check_output', return_value=SHA), \
             patch.object(gateway, 'healthy'), patch.object(gateway, 'check_http'), \
             patch.object(gateway, 'representative_with_retry', side_effect=[True, ValueError('candidate failed')]), \
             patch('builtins.print') as output:
            with self.assertRaises(ValueError):
                gateway.deploy(SHA, TREE, '123-1')
            self.assertTrue(any(call.args[:3] == ('versions', 'deploy', OLD + '@100') for call in run.call_args_list))
            output.assert_any_call('representative_probe baseline=passed')
            output.assert_any_call('representative_probe candidate=failed')

    def test_representative_results_distinguish_unconfigured_and_passed(self):
        for baseline, expected in ((None, 'not_configured'), (True, 'passed')):
            with self.subTest(baseline=baseline), \
                 patch.object(gateway, 'active_version', side_effect=[OLD, OLD, NEW, NEW]), \
                 patch.object(gateway, 'version', side_effect=[snapshot(), candidate()]), \
                 patch.object(gateway, 'run', return_value='Worker Version ID: ' + NEW), \
                 patch.dict(gateway.os.environ, {'GITHUB_REPOSITORY': 'owner/repo'}), \
                 patch.object(gateway.subprocess, 'check_output', return_value=SHA), \
                 patch.object(gateway, 'healthy'), \
                 patch.object(gateway, 'representative_with_retry', return_value=baseline) as sample, \
                 patch('builtins.print') as output:
                gateway.deploy(SHA, TREE, '123-1')
                output.assert_any_call('representative_probe baseline=' + expected)
                output.assert_any_call('representative_probe candidate=' + ('passed' if baseline else 'skipped_not_configured'))
                self.assertEqual(sample.call_count, 2 if baseline else 1)

    def test_workflow_requires_successful_main_check_and_serializes_deploys(self):
        workflow = yaml.safe_load((Path(__file__).resolve().parents[1] / '.github/workflows/ci.yml').read_text(encoding='utf-8'))
        job = workflow['jobs']['deploy-gateway']
        self.assertEqual(job['needs'], 'check')
        self.assertIn("github.event_name == 'push'", job['if'])
        self.assertIn("github.event_name == 'workflow_dispatch'", job['if'])
        self.assertIn("github.ref == 'refs/heads/main'", job['if'])
        self.assertIn("vars.OPENCIGAN_WORKER_AUTO_DEPLOY == '1'", job['if'])
        self.assertEqual(job['concurrency']['group'], 'opencigan-production-gateway')
        self.assertFalse(job['concurrency']['cancel-in-progress'])

    def test_live_config_fails_closed_for_unknown_or_missing_bindings(self):
        old = snapshot()
        config = gateway.binding_config(old)
        self.assertFalse(config['workers_dev'])
        self.assertEqual(len(config['ratelimits']), 8)
        old['resources']['bindings'].append({'name': 'OTHER', 'type': 'queue'})
        with self.assertRaises(ValueError):
            gateway.binding_config(old)
        old = snapshot()
        old['resources']['bindings'][1]['type'] = 'plain_text'
        with self.assertRaises(ValueError):
            gateway.binding_config(old)
        old = snapshot()
        old['resources']['bindings'] = old['resources']['bindings'][1:]
        with self.assertRaises(ValueError):
            gateway.binding_config(old)

    def test_each_required_rate_limiter_is_checked_before_deployment(self):
        names = ('SEARCH_RATE', 'GENERAL_RATE', 'TIMETABLE_RATE', 'CALENDAR_RATE',
                 'MEAL_RATE', 'ADMIN_RATE', 'WEBHOOK_RATE', 'SUGGESTION_RATE')
        for name in names:
            for invalid in ('missing', 'wrong_type'):
                with self.subTest(binding=name, invalid=invalid):
                    old = snapshot()
                    bindings = old['resources']['bindings']
                    index = next(i for i, binding in enumerate(bindings) if binding['name'] == name)
                    if invalid == 'missing':
                        bindings.pop(index)
                    else:
                        bindings[index] = {'name': name, 'type': 'secret_text'}
                    with self.assertRaises(ValueError):
                        gateway.binding_config(old)

    def test_candidate_detects_binding_or_runtime_drift(self):
        old, new = snapshot(), candidate()
        self.assertTrue(gateway.equivalent_bindings(old, new))
        new['resources']['bindings'][0]['service_id'] = 'other'
        self.assertFalse(gateway.equivalent_bindings(old, new))
        new = snapshot()
        new['resources']['script_runtime']['compatibility_date'] = '2027-01-01'
        self.assertFalse(gateway.equivalent_bindings(old, new))

    def test_unknown_resources_fail_closed(self):
        old = snapshot()
        old['resources']['other'] = {'unexpected': True}
        with self.assertRaises(ValueError):
            gateway.binding_config(old)
    def test_candidate_drift_does_not_switch_traffic(self):
        old, new = snapshot(), candidate()
        new['resources']['bindings'][0]['service_id'] = 'other'
        with patch.object(gateway, 'active_version', return_value=OLD), \
             patch.object(gateway, 'version', side_effect=[old, new]), \
             patch.object(gateway, 'run', return_value='Worker Version ID: ' + NEW) as run:
            with self.assertRaises(ValueError):
                gateway.deploy(SHA, TREE, '123-1')
            self.assertFalse(any(call.args[:2] == ('versions', 'deploy') for call in run.call_args_list))

    def test_health_failure_rolls_back_previous_version(self):
        with patch.object(gateway, 'active_version', side_effect=[OLD, OLD, NEW, NEW, OLD]), \
             patch.object(gateway, 'version', side_effect=[snapshot(), candidate()]), \
             patch.object(gateway, 'run', return_value='Worker Version ID: ' + NEW) as run, \
             patch.dict(gateway.os.environ, {'GITHUB_REPOSITORY': 'owner/repo'}), \
             patch.object(gateway.subprocess, 'check_output', return_value=SHA), \
             patch.object(gateway, 'healthy', side_effect=ValueError('health failed')), \
             patch.object(gateway, 'check_http'), patch('builtins.print') as output:
            with self.assertRaises(ValueError):
                gateway.deploy(SHA, TREE, '123-1')
            self.assertTrue(any(call.args[:3] == ('versions', 'deploy', OLD + '@100') for call in run.call_args_list))
            output.assert_any_call('representative_probe candidate=skipped_precheck_failed')

    def test_split_traffic_is_not_replaced(self):
        with patch.object(gateway, 'deployments', return_value=[{'created_on': '2026-01-01', 'versions': [
                {'version_id': OLD, 'percentage': 50}, {'version_id': NEW, 'percentage': 50}]}]):
            with self.assertRaises(ValueError):
                gateway.active_version()

    def test_rollback_observation_retries_and_waits_for_propagation(self):
        with patch.object(gateway, 'active_version', side_effect=[ValueError('temporary'), NEW]), \
             patch.object(gateway.time, 'sleep'):
            self.assertEqual(gateway.active_with_retry(), NEW)
        with patch.object(gateway, 'active_version', side_effect=[NEW, OLD]), \
             patch.object(gateway.time, 'sleep'):
            gateway.wait_active(OLD)

    def test_rollback_does_not_blindly_overwrite_unknown_state(self):
        with patch.object(gateway, 'active_version', side_effect=ValueError('unknown')), \
             patch.object(gateway.time, 'sleep'):
            with self.assertRaisesRegex(RuntimeError, 'cannot safely determine'):
                gateway.active_with_retry()

    def test_success_records_expected_version_and_checks_health(self):
        with patch.object(gateway, 'active_version', side_effect=[OLD, OLD, NEW, NEW]), \
             patch.object(gateway, 'version', side_effect=[snapshot(), candidate()]), \
             patch.object(gateway, 'run', return_value='Worker Version ID: ' + NEW) as run, \
             patch.dict(gateway.os.environ, {'GITHUB_REPOSITORY': 'owner/repo'}), \
             patch.object(gateway.subprocess, 'check_output', return_value=SHA), \
             patch.object(gateway, 'healthy') as health:
            gateway.deploy(SHA, TREE, '123-1')
            health.assert_called_once()
            self.assertTrue(any(call.args[:3] == ('versions', 'deploy', NEW + '@100') for call in run.call_args_list))

    def test_main_advance_prevents_old_candidate_deployment(self):
        with patch.object(gateway, 'active_version', side_effect=[OLD, OLD]), \
             patch.object(gateway, 'version', side_effect=[snapshot(), candidate()]), \
             patch.object(gateway, 'run', return_value='Worker Version ID: ' + NEW) as run, \
             patch.dict(gateway.os.environ, {'GITHUB_REPOSITORY': 'owner/repo'}), \
             patch.object(gateway.subprocess, 'check_output', return_value='c' * 40):
            gateway.deploy(SHA, TREE, '123-1')
            self.assertFalse(any(call.args[:2] == ('versions', 'deploy') for call in run.call_args_list))

    def test_unchanged_tree_is_skipped(self):
        old = snapshot()
        old['annotations'] = {'workers/tag': TREE}
        with patch.object(gateway, 'active_version', return_value=OLD), \
             patch.object(gateway, 'version', return_value=old), \
             patch.object(gateway, 'run') as run, patch('builtins.print') as output:
            gateway.deploy(SHA, TREE, '123-1')
            run.assert_not_called()
            output.assert_any_call('representative_probe baseline=skipped_source_unchanged candidate=skipped_source_unchanged')


if __name__ == '__main__':
    unittest.main()

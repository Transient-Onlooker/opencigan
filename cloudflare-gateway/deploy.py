"""Deploy a tested gateway version while preserving its live bindings."""
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
import time
from datetime import datetime, timedelta, timezone
from urllib.parse import urlencode

WORKER = 'opensigan-private-api'
UUID = re.compile(r'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
SHA = re.compile(r'^[0-9a-f]{40}$')
HERE = Path(__file__).resolve().parent
COMMAND_TIMEOUT = {'lookup': 20, 'upload': 120, 'switch': 45, 'rollback': 45}


class PhaseTimeout(subprocess.SubprocessError):
    pass


def run(*args, phase='lookup'):
    seconds = COMMAND_TIMEOUT[phase]
    try:
        return subprocess.check_output(['wrangler', *args], text=True, timeout=seconds)
    except subprocess.TimeoutExpired:
        raise PhaseTimeout(f'Wrangler {phase} timed out after {seconds}s') from None


def deployments():
    return json.loads(run('deployments', 'list', '--name', WORKER, '--json'))


def active_version():
    history = deployments()
    if not isinstance(history, list) or not history:
        raise ValueError('deployment history unavailable')
    latest = max(history, key=lambda item: item['created_on'])
    versions = latest['versions']
    if len(versions) != 1 or versions[0]['percentage'] != 100 or not UUID.fullmatch(versions[0]['version_id']):
        raise ValueError('unexpected active deployment; refusing to change traffic')
    return versions[0]['version_id']


def version(version_id):
    if not UUID.fullmatch(version_id):
        raise ValueError('invalid version id')
    return json.loads(run('versions', 'view', version_id, '--name', WORKER, '--json'))


def binding_config(old):
    resources = old['resources']
    if set(resources) - {'script', 'script_runtime', 'bindings'}:
        raise ValueError('unsupported live worker resources')
    runtime = resources['script_runtime']
    config = {'name': WORKER, 'main': str(HERE / 'src/index.mjs'),
              'compatibility_date': runtime['compatibility_date'], 'workers_dev': False,
              'vpc_services': [], 'ratelimits': []}
    if runtime.get('compatibility_flags'):
        config['compatibility_flags'] = runtime['compatibility_flags']
    names = set()
    kinds = {}
    for binding in resources['bindings']:
        name, kind = binding['name'], binding['type']
        if name in names:
            raise ValueError('duplicate binding')
        names.add(name)
        kinds[name] = kind
        if kind == 'vpc_service':
            config['vpc_services'].append({'binding': name, 'service_id': binding['service_id'], 'remote': True})
        elif kind == 'ratelimit':
            config['ratelimits'].append({'name': name, 'namespace_id': binding['namespace_id'], 'simple': binding['simple']})
        elif kind not in ('plain_text', 'secret_text'):
            raise ValueError('unsupported live binding type')
    required = {'PRIVATE_API', 'PROXY_IP_SIGNING_KEY', 'SEARCH_RATE', 'GENERAL_RATE', 'TIMETABLE_RATE',
                'CALENDAR_RATE', 'MEAL_RATE', 'ADMIN_RATE', 'WEBHOOK_RATE', 'SUGGESTION_RATE'}
    if not required.issubset(names):
        raise ValueError('required live binding missing')
    expected = {'PRIVATE_API': 'vpc_service', 'PROXY_IP_SIGNING_KEY': 'secret_text',
                **{name: 'ratelimit' for name in required if name.endswith('_RATE')}}
    if any(kinds[name] != kind for name, kind in expected.items()):
        raise ValueError('required live binding has unexpected type')
    return config


def equivalent_bindings(left, right):
    def normalized(data):
        return sorted((json.dumps(item, sort_keys=True, separators=(',', ':')) for item in data['resources']['bindings']))
    return (set(left['resources']) == set(right['resources']) and
            normalized(left) == normalized(right) and left['resources']['script_runtime'] == right['resources']['script_runtime'])


def check_http(path, expected):
    result = subprocess.run(
        ['curl', '-sS', '-L', '--max-time', '15', '-w', '\n%{http_code}',
         'https://opencigan.mcv.kr' + path],
        capture_output=True, text=True, timeout=20)
    if result.returncode != 0:
        raise ValueError('health request failed for ' + path + ': ' + result.stderr.strip())
    body, _, code = result.stdout.rpartition('\n')
    status = int(code)
    if status < 400 and path.endswith('/status') and json.loads(body).get('status') != 'ok':
        raise ValueError('unexpected status payload')
    if status != expected:
        raise ValueError('unexpected health status for ' + path + ': ' + str(status))


def healthy():
    check_http('/api/v1/status', 200)
    check_http('/api/v1/admin/school-usage', 401)


def representative_health():
    """Check a configured, operator-selected search and timetable sample."""
    school = configured_probe_school()
    name = school.split(':', 1)[1]
    today = datetime.now(timezone(timedelta(hours=9))).date()
    week = (today - timedelta(days=today.weekday())).isoformat()
    paths = ('/api/v1/schools?' + urlencode({'q': name}),
             '/api/v1/timetable?' + urlencode({'school': school, 'week': week}),
             '/api/v1/timetable.ics?' + urlencode({'school': school, 'grade': 1, 'class': 1}))
    for index, path in enumerate(paths):
        try:
            result = subprocess.run(['curl', '-sS', '--max-time', '15', '-w', '\n%{http_code}',
                                     'https://opencigan.mcv.kr' + path],
                                    capture_output=True, text=True, timeout=20)
        except (subprocess.SubprocessError, OSError):
            # TimeoutExpired and OS errors can embed the request URL in their traceback.
            raise ValueError('representative lookup request failed') from None
        if result.returncode:
            raise ValueError('representative lookup failed')
        body, _, code = result.stdout.rpartition('\n')
        if code != '200':
            raise ValueError('representative lookup returned unexpected status')
        if index == 2:
            if not body.startswith('BEGIN:VCALENDAR') or 'END:VCALENDAR' not in body:
                raise ValueError('representative calendar returned invalid payload')
        elif index == 0:
            payload = json.loads(body)
            schools = payload.get('schools') if isinstance(payload, dict) else None
            if not isinstance(schools, list) or not any(
                    isinstance(item, dict) and item.get('id') == school for item in schools):
                raise ValueError('representative school was not found')
        else:
            payload = json.loads(body)
            if (not isinstance(payload, dict) or payload.get('schoolId') != school
                    or not isinstance(payload.get('records'), list)):
                raise ValueError('representative lookup returned invalid payload')
    return True


def configured_probe_school():
    school = os.environ.get('OPENCIGAN_DEPLOY_PROBE_SCHOOL', '').strip()
    if not school:
        raise ValueError('deployment probe school is required')
    if not re.fullmatch(r'[1-9][0-9]*:[^:\r\n]{1,50}', school):
        raise ValueError('invalid deployment probe school')
    return school


def representative_with_retry():
    for attempt in range(2):
        try:
            return representative_health()
        except (ValueError, subprocess.SubprocessError, OSError):
            if attempt:
                raise
            time.sleep(2)


def wait_active(target):
    for attempt in range(12):
        try:
            if active_version() == target:
                return
        except (subprocess.SubprocessError, ValueError, KeyError):
            pass
        if attempt < 11:
            time.sleep(5)
    raise RuntimeError('deployment state did not converge to expected version')


def active_with_retry():
    for attempt in range(3):
        try:
            return active_version()
        except (subprocess.SubprocessError, ValueError, KeyError):
            if attempt == 2:
                raise RuntimeError('cannot safely determine active version for rollback')
            time.sleep(5)


def deploy(sha, tree, run_id):
    if not SHA.fullmatch(sha) or not SHA.fullmatch(tree) or not re.fullmatch(r'[0-9]+-[0-9]+', run_id):
        raise ValueError('invalid deployment identity')
    configured_probe_school()
    previous = active_version()
    old = version(previous)
    if old.get('annotations', {}).get('workers/tag') == tree:
        print('gateway source unchanged; active version', previous)
        print('representative_probe baseline=skipped_source_unchanged candidate=skipped_source_unchanged')
        return
    config = binding_config(old)
    with tempfile.TemporaryDirectory(prefix='gateway-deploy-') as tmp:
        config_path = Path(tmp) / 'wrangler.json'
        config_path.write_text(json.dumps(config), encoding='utf-8')
        os.chmod(config_path, 0o600)
        output = run('versions', 'upload', '--config', str(config_path), '--keep-vars', '--strict',
                     '--tag', tree, '--message', 'git=' + sha + ' run=' + run_id, phase='upload')
    match = re.search(r'Worker Version ID:\s*([0-9a-f-]{36})', output)
    if not match or not UUID.fullmatch(match.group(1)):
        raise ValueError('uploaded version identifier unavailable')
    candidate = match.group(1)
    uploaded = version(candidate)
    annotations = uploaded.get('annotations', {})
    if annotations.get('workers/tag') != tree or annotations.get('workers/message') != 'git=' + sha + ' run=' + run_id:
        raise ValueError('candidate identity mismatch')
    if not equivalent_bindings(old, uploaded):
        raise ValueError('candidate settings differ from live version')
    if active_version() != previous:
        raise ValueError('active deployment changed during preparation')
    latest = subprocess.check_output(['gh', 'api', 'repos/' + os.environ['GITHUB_REPOSITORY'] + '/commits/main', '--jq', '.sha'],
                                     text=True, timeout=COMMAND_TIMEOUT['lookup']).strip()
    if latest != sha:
        print('main advanced; a later CI run will deploy')
        return
    try:
        baseline = representative_with_retry()
    except (ValueError, subprocess.SubprocessError, OSError):
        baseline = False
    baseline_state = 'passed' if baseline else 'failed'
    print('representative_probe baseline=' + baseline_state)
    candidate_reported = False
    try:
        try:
            run('versions', 'deploy', candidate + '@100', '--name', WORKER, '--yes', '--message', 'git=' + sha, phase='switch')
        except PhaseTimeout:
            # The provider may have accepted the switch even if the local CLI lost its reply.
            print('traffic switch timed out; checking active version before continuing')
        wait_active(candidate)
        healthy()
        if baseline:
            try:
                representative_with_retry()
            except (ValueError, subprocess.SubprocessError, OSError):
                print('representative_probe candidate=failed')
                candidate_reported = True
                raise
            print('representative_probe candidate=passed')
            candidate_reported = True
        else:
            print('representative_probe candidate=skipped_' + baseline_state)
            candidate_reported = True
        if active_version() != candidate:
            raise ValueError('active deployment changed during verification')
    except Exception:
        if not candidate_reported:
            print('representative_probe candidate=skipped_precheck_failed')
        observed = active_with_retry()
        if observed == candidate:
            try:
                run('versions', 'deploy', previous + '@100', '--name', WORKER, '--yes',
                    '--message', 'rollback git=' + sha, phase='rollback')
            except PhaseTimeout:
                print('rollback command timed out; checking active version without resending')
            wait_active(previous)
            check_http('/api/v1/status', 200)
            print('rolled back to', previous)
        elif observed == previous:
            print('previous version still active; no rollback issued')
        else:
            print('unexpected active version; no rollback issued')
        raise
    print('deployed git', sha, 'source', tree, 'version', candidate, 'previous', previous)


if __name__ == '__main__':
    deploy(os.environ['GITHUB_SHA'], os.environ['GATEWAY_TREE'],
           os.environ['GITHUB_RUN_ID'] + '-' + os.environ['GITHUB_RUN_ATTEMPT'])

"""Read-only comparison of production sources against a locally fetched main."""
import json
import os
import re
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
WORKER = 'opensigan-private-api'
PI = """
import json, subprocess, re
from datetime import datetime, timezone
from pathlib import Path
path = Path.home()/'opensigan-releases/current'
release = path.resolve(strict=True)
for name in ('opensigan', 'opencigan-internal'):
    subprocess.run(['systemctl','--user','is-active','--quiet',name],check=True)
    pid = subprocess.check_output(['systemctl','--user','show',name,'-p','MainPID','--value'],text=True).strip()
    if not pid.isdigit() or Path('/proc',pid,'cwd').resolve() != release:
        raise RuntimeError('service mismatch')
match = re.fullmatch(r'(?:release-pr[0-9]+-([a-f0-9]{7,40})(?:[.][a-zA-Z0-9]+)?|candidate-([a-f0-9]{7,40}))', release.name)
if not match or not path.is_symlink() or path.resolve() != release:
    raise RuntimeError('unknown release')
print(json.dumps([match[1] or match[2],datetime.fromtimestamp(path.lstat().st_mtime,timezone.utc).isoformat()]))
"""


def run(*args, stdin=None):
    return subprocess.check_output(args, cwd=ROOT, text=True, encoding='utf-8',
                                   input=stdin, timeout=35, stderr=subprocess.DEVNULL).strip()


def wrangler(*args):
    return json.loads(run('wrangler.cmd' if os.name == 'nt' else 'wrangler', *args, '--json'))


def pages():
    rows = wrangler('pages', 'deployment', 'list', '--project-name', 'opencigan',
                    '--environment', 'production')
    row = rows[0]
    # The CLI formats successful deployments as relative times, not ISO dates.
    if row['Branch'] != 'main' or not re.fullmatch(
            r'(?:\d+ (?:second|minute|hour|day|week|month|year)s? ago|just now)', row['Status']):
        raise ValueError('ambiguous Pages status')
    return row['Source'], row['Status']


def worker():
    history = wrangler('deployments', 'list', '--name', WORKER)
    deployment = max(history, key=lambda d: d['created_on'])
    version, = deployment['versions']
    identity = version['version_id']
    if version['percentage'] != 100 or not re.fullmatch('[a-f0-9-]{36}', identity):
        raise ValueError('ambiguous traffic')
    meta = wrangler('versions', 'view', identity, '--name', WORKER)['annotations']
    match = re.fullmatch(r'git=([a-f0-9]{40}) run=\d+-\d+', meta['workers/message'])
    if not match or run('git', 'rev-parse', match[1] + ':cloudflare-gateway/src') != meta['workers/tag']:
        raise ValueError('unverified tree')
    return match[1], datetime.fromisoformat(deployment['created_on'].replace('Z', '+00:00')).isoformat()


def pi():
    sha, stamp = json.loads(run('ssh', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=8',
                                'rpi', 'python3', '-', stdin=PI))
    return sha, datetime.fromisoformat(stamp).isoformat()


def compare(probe, target, paths):
    try:
        sha, stamp = probe()
        if not re.fullmatch('[a-f0-9]{7,40}', sha):
            raise ValueError('no source commit')
        commit = run('git', 'rev-parse', '--verify', sha + '^{commit}')
        changes = run('git', 'diff', '--name-only', commit, target, '--', *paths)
        return dict(commit=commit, deployed=stamp, status='different' if changes else 'match')
    except (OSError, subprocess.SubprocessError, KeyError, IndexError, ValueError, TypeError):
        return dict(status='unknown')


def main():
    target = run('git', 'rev-parse', '--verify', 'origin/main^{commit}')
    report = {
        'pages': compare(pages, target, ['frontend', 'docs/openapi.yaml']),
        'worker': compare(worker, target, ['cloudflare-gateway/src']),
        'pi': compare(pi, target, ['backend', 'deploy']),
    }
    print(json.dumps(dict(target=target, checked=datetime.now(timezone.utc).isoformat(),
                          components=report), indent=2))
    return int(any(row['status'] != 'match' for row in report.values()))


if __name__ == '__main__':
    sys.exit(main())

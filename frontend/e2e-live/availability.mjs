import { appendFile } from 'node:fs/promises';
import { setTimeout as wait } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

const origin = 'https://opencigan.mcv.kr';
const probes = [
  ['web', '/', async response => (await response.text()).includes('id="app"')],
  ['api', '/api/v1/status', async response => (await response.json())?.status === 'ok'],
];

export async function checkAvailability({
  request = fetch, pause = wait, previousFailed = false,
} = {}) {
  const check = async ([name, path, validate]) => {
    try {
      const response = await request(origin + path, {
        method: 'GET', redirect: 'error', signal: AbortSignal.timeout(10_000),
      });
      if (response.status === 200 && await validate(response)) return null;
    } catch {
      // Public reports only include the failing stage, never the response or exception.
    }
    return name;
  };
  const first = (await Promise.all(probes.map(check))).filter(Boolean);
  if (!first.length) return { status: previousFailed ? 'recovered' : 'healthy', stages: [] };

  await pause(20_000);
  const remaining = (await Promise.all(probes.filter(([name]) => first.includes(name)).map(check))).filter(Boolean);
  return remaining.length
    ? { status: 'unavailable', stages: remaining }
    : { status: previousFailed ? 'recovered' : 'transient', stages: first };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const result = await checkAvailability({ previousFailed: process.env.PREVIOUS_AVAILABILITY_FAILED === 'true' });
  const message = `Public availability: ${result.status}${result.stages.length ? ` (${result.stages.join(', ')})` : ''}`;
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, `${message}\n`);
  console.log(result.status === 'unavailable' ? `::error::${message}`
    : result.status === 'transient' ? `::warning::${message}` : message);
  if (result.status === 'unavailable') process.exitCode = 1;
}

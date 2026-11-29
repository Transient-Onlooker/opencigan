// Synthetic request generator for the Python WSGI interoperability test.
import worker from '../src/index.mjs';

const key = 's'.repeat(32);
const forwarded = [];
const allow = { limit: async () => ({ success: true }) };
const env = {
  PROXY_IP_SIGNING_KEY: key,
  PRIVATE_API: { fetch: async (request) => {
    forwarded.push({ url: request.url, headers: Object.fromEntries(request.headers) });
    return new Response('{}');
  } },
  SEARCH_RATE: allow, GENERAL_RATE: allow, TIMETABLE_RATE: allow, CALENDAR_RATE: allow,
};
for (const ip of ['203.0.113.9', '198.51.100.10']) {
  const request = new Request('https://opencigan.pages.dev/api/v1/timetable?school=2%3ATest&week=invalid', {
    headers: { 'CF-Connecting-IP': ip, 'X-Forwarded-For': '192.0.2.77', 'X-Opencigan-Client-IP': '192.0.2.77' },
  });
  const response = await worker.fetch(request, env);
  if (response.status !== 200) throw new Error(`gateway fixture failed: ${response.status}`);
}
process.stdout.write(JSON.stringify(forwarded));

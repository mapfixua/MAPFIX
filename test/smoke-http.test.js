'use strict';

process.env.SUPABASE_URL = 'http://127.0.0.1:9';
process.env.SUPABASE_ANON_KEY = 'test-anon-key';
process.env.SUPABASE_SERVICE_ROLE_KEY = '';
process.env.JWT_SECRET = 'smoke-test-jwt-secret';
process.env.READ_DATA_CACHE_TTL_MS = '120000';
process.env.NODE_ENV = 'test';
delete process.env.VERCEL;
delete process.env.GEMINI_API_KEY;

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const fs = require('fs');
const path = require('path');
const app = require('../server.js');
const { signToken } = require('../auth-jwt.js');
const { isPublicTestLocation } = require('../seo.js');

const data = JSON.parse(fs.readFileSync(path.join(__dirname, '../data.json'), 'utf8'));
const card = (data.mockLocations || []).find(
  (row) => row && row.id && !row.deletedAt && !isPublicTestLocation(row)
);

function request(method, urlPath, { body, headers } = {}) {
  const payload =
    body == null ? null : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        method,
        path: urlPath,
        headers: {
          ...(payload
            ? { 'Content-Type': 'application/json', 'Content-Length': String(payload.length) }
            : {}),
          ...(headers || {}),
        },
      },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          resolve({
            status: res.statusCode,
            headers: res.headers,
            text: Buffer.concat(chunks).toString('utf8'),
          });
        });
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

let server;
let port;

test.before(async () => {
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = server.address().port;
});

test.after(async () => {
  if (!server) return;
  await new Promise((resolve) => server.close(resolve));
});

test('home, map, card, search, claim and analytics notrack', async () => {
  assert.ok(card, 'у data.json має бути публічна картка для smoke-тесту');

  const home = await request('GET', '/');
  assert.equal(home.status, 200);
  assert.match(home.headers['content-type'] || '', /text\/html/);
  assert.match(home.text, /Коцюбинськ/);
  assert.equal(home.headers['x-content-type-options'], 'nosniff');
  const csp = home.headers['content-security-policy'] || '';
  assert.match(csp, /tile\.openstreetmap\.org/);
  assert.match(csp, /fonts\.googleapis\.com/);
  assert.match(csp, /fonts\.gstatic\.com/);

  const map = await request('GET', '/kyiv/kotsiubynske');
  assert.equal(map.status, 200);
  assert.match(map.text, /Коцюбинськ/);

  const page = await request('GET', `/p/${encodeURIComponent(card.id)}`);
  assert.equal(page.status, 200, page.text.slice(0, 180));
  assert.match(page.headers['content-type'] || '', /text\/html/);

  const sitemap = await request('GET', '/sitemap.xml');
  assert.equal(sitemap.status, 200);
  assert.match(String(sitemap.headers['cache-control'] || ''), /s-maxage=1800/);
  assert.match(String(sitemap.headers['cache-control'] || ''), /stale-while-revalidate=86400/);

  const search = await request('POST', '/api/search-ai', { body: { text: 'манікюр' } });
  assert.equal(search.status, 200, search.text.slice(0, 240));
  const parsed = JSON.parse(search.text);
  assert.ok(parsed.category || parsed.service || parsed.suggestions);

  const register = await request('POST', '/api/register', {
    body: { login: 'ні', password: 'secret', role: 'client' },
  });
  assert.equal(register.status, 400);
  assert.doesNotMatch(register.text, /postgres|stack|service_role/i);

  const claim = await request('POST', '/api/locations/no-such-card/claim-by-phone', {
    body: { phone: '+380501112233' },
  });
  assert.equal(claim.status, 404);

  const quiet = await request('POST', '/api/analytics/page', {
    headers: { Cookie: 'mf_notrack=1' },
    body: { path: '/', sid: 'should-not-matter' },
  });
  assert.equal(quiet.status, 200);
  assert.deepEqual(JSON.parse(quiet.text), { ok: true });

  const anonAdmin = await request('GET', '/api/admin/overview');
  assert.equal(anonAdmin.status, 401);

  const clientToken = signToken(
    { id: '00000000-0000-4000-8000-000000000001', login: 'client', role: 'client' },
    process.env.JWT_SECRET
  );
  const clientAdmin = await request('GET', '/api/admin/overview', {
    headers: { Cookie: `mapfix_auth=${clientToken}` },
  });
  assert.equal(clientAdmin.status, 403);

  const health = await request('GET', '/api/health');
  assert.equal(health.status, 503);
  const healthBody = JSON.parse(health.text);
  assert.equal(healthBody.ok, false);
  assert.equal(healthBody.database, 'error');
  assert.equal(typeof healthBody.ms, 'number');
  assert.doesNotMatch(health.text, /stack|ECONN|fetch|apikey|service_role/i);

  const broken = await request('POST', '/api/login', {
    body: '{',
    headers: { 'Content-Type': 'application/json' },
  });
  assert.equal(broken.status, 400);
  assert.doesNotMatch(broken.text, /Unexpected|stack|at /);
  assert.match(broken.text, /Некоректний запит/);
});

test('GET claim-telegram redirects the browser to Telegram', async () => {
  const missing = await request('GET', '/api/locations/no-such-card/claim-telegram', {
    headers: { Accept: 'text/html' },
  });
  assert.equal(missing.status, 404);
  assert.match(missing.text, /Локацію не знайдено/);

  const unclaimed = (data.mockLocations || []).find(
    (row) => row && row.id && !row.deletedAt && !row.providerId && !isPublicTestLocation(row)
  );
  assert.ok(unclaimed, 'у data.json має бути незабрана картка');
  const res = await request(
    'GET',
    '/api/locations/' + encodeURIComponent(unclaimed.id) + '/claim-telegram',
    { headers: { Accept: 'text/html' } }
  );
  assert.equal(res.status, 302);
  assert.match(res.headers.location || '', /^https:\/\/t\.me\//);
  assert.equal(res.headers['cache-control'], 'no-store');

  const json = await request(
    'GET',
    '/api/locations/' + encodeURIComponent(unclaimed.id) + '/claim-telegram',
    { headers: { Accept: 'application/json' } }
  );
  assert.equal(json.status, 200);
  const body = JSON.parse(json.text);
  assert.equal(body.ok, true);
  assert.match(body.botUrl, /^https:\/\/t\.me\//);
});

test('registration is rate limited', async () => {
  let limited = 0;
  for (let i = 0; i < 45; i += 1) {
    const res = await request('POST', '/api/register', {
      body: { login: 'bad login', password: 'x', role: 'client' },
    });
    if (res.status === 429) limited += 1;
  }
  assert.ok(limited > 0, 'після серії реєстрацій має бути 429');
});

'use strict';

require('./env.js');

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const path = require('path');
const auth = require('../public/js/auth-flow.js');
const seo = require('../seo.js');
const events = require('../analytics-events.js');
const app = require('../server.js');

function request(port, urlPath, { method = 'GET', body } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : null;
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: urlPath,
        method,
        headers: payload
          ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload), 'User-Agent': 'Mozilla/5.0' }
          : { 'User-Agent': 'Mozilla/5.0' },
      },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
      }
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

test('?role=provider opens the master form and master CTAs pass that role', () => {
  const fromLink = auth.claimRegistrationState({ role: 'provider' });
  assert.equal(fromLink.role, 'provider');
  assert.equal(fromLink.roleLocked, false);

  const seoSrc = fs.readFileSync(path.join(__dirname, '../seo.js'), 'utf8');
  assert.match(seoSrc, /href="\/register\.html\?role=provider">Надаєте послугу\? Додайте картку безкоштовно/);
  assert.match(seoSrc, /href="\/register\.html\?role=provider">Додати свій бізнес безкоштовно/);
  assert.match(seoSrc, /\/register\.html\?role=provider', 'Додати свій бізнес'/);

  const page = seo.renderKotsyubynskeCategory({
    catalog: { home: { name: 'Дім', subcats: { plumber: { name: 'Сантехнік' } } } },
    locations: [],
    slug: 'santehnik',
  });
  if (page && page.html) {
    assert.match(page.html, /register\.html\?role=provider/);
  }
});

test('failed registration log keeps reason, role and page, not the login', () => {
  const prepared = events.prepareEventRow(
    {
      headers: { 'user-agent': 'Mozilla/5.0 Chrome/120' },
      body: { login: 'secret_user', password: 'hunter2', email: 'a@b.c', path: '/register.html?role=provider' },
    },
    {
      type: 'register',
      meta: { failed: 1, reason: 'login_format', role: 'provider' },
      path: '/register.html?role=provider',
    }
  );
  assert.equal(prepared.ok, true);
  assert.equal(prepared.row.event_type, 'register');
  assert.equal(prepared.row.meta.failed, 1);
  assert.equal(prepared.row.meta.reason, 'login_format');
  assert.equal(prepared.row.meta.role, 'provider');
  assert.equal(prepared.row.path, '/register.html?role=provider');
  const packed = JSON.stringify(prepared.row);
  assert.equal(packed.includes('secret_user'), false);
  assert.equal(packed.includes('hunter2'), false);
  assert.equal(packed.includes('a@b.c'), false);
  assert.ok(prepared.row.created_at == null || typeof prepared.row.created_at === 'string');
});

test('bad signup and the client fail beacon answer without storing the login', async (t) => {
  const server = app.listen(0);
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const { port } = server.address();
  const bad = await request(port, '/api/register', {
    method: 'POST',
    body: { login: 'ні', password: 'secret12', role: 'provider', path: '/register.html?role=provider' },
  });
  assert.equal(bad.status, 400);
  assert.match(bad.body, /Логін/);
  const beacon = await request(port, '/api/register/fail', {
    method: 'POST',
    body: { reason: 'login_format', role: 'provider', path: '/register.html?role=provider' },
  });
  assert.equal(beacon.status, 200);
  assert.match(beacon.body, /"ok":true/);
  assert.equal(beacon.body.includes('secret12'), false);
});

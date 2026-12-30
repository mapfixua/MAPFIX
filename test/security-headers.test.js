'use strict';

require('./env.js');

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const app = require('../server.js');

function get(port, urlPath) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { hostname: '127.0.0.1', port, path: urlPath, method: 'GET' },
      (res) => {
        res.resume();
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers }));
      }
    );
    req.on('error', reject);
    req.end();
  });
}

test('home page Permissions-Policy allows microphone and geolocation for self', async (t) => {
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const { port } = server.address();
  const res = await get(port, '/');
  assert.equal(res.status, 200);

  const policy = String(res.headers['permissions-policy'] || '');
  assert.ok(policy.includes('microphone=(self)'), `expected microphone=(self) in "${policy}"`);
  assert.ok(policy.includes('geolocation=(self)'), `expected geolocation=(self) in "${policy}"`);
  assert.equal(policy.includes('microphone=()'), false, `did not expect microphone=() in "${policy}"`);
});

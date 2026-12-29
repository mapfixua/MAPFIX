'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');

function startServer(handler) {
  const srv = http.createServer(handler);
  return new Promise((resolve) => {
    srv.listen(0, '127.0.0.1', () => resolve(srv));
  });
}

function closeServer(srv) {
  if (!srv) return Promise.resolve();
  return new Promise((resolve) => srv.close(resolve));
}

function httpRequest(port, method, urlPath, { body, headers } = {}) {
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

let mockSupabase;
let supabaseHits = 0;
let appServer;
let appPort;

test.before(async () => {
  mockSupabase = await startServer((req, res) => {
    supabaseHits += 1;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end('[]');
  });
  const sbPort = mockSupabase.address().port;

  process.env.SUPABASE_URL = `http://127.0.0.1:${sbPort}`;
  process.env.SUPABASE_ANON_KEY = 'test-anon-key';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
  process.env.JWT_SECRET = 'analytics-bot-guard-test-secret';
  process.env.READ_DATA_CACHE_TTL_MS = '120000';
  process.env.NODE_ENV = 'test';
  delete process.env.VERCEL;

  const app = require('../server.js');
  appServer = await startServer(app);
  appPort = appServer.address().port;
});

test.after(async () => {
  await closeServer(appServer);
  await closeServer(mockSupabase);
});

const BOT_AGENTS = [
  'meta-webindexer/1.1 (+https://developers.facebook.com/docs/sharing/webmasters/crawler)',
  'meta-externalagent/1.1',
  'meta-externalads/1.0',
  'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
  'Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)',
  'GPTBot/1.0',
  'ClaudeBot/1.0',
  'Mozilla/5.0 (compatible; Bytespider)',
  'Mozilla/5.0 (compatible; AhrefsBot/7.0)',
  'SemrushBot/7',
  'facebookexternalhit/1.1',
  'TelegramBot (like TwitterBot)',
  'CustomCrawler/1.0',
  'MySpider/2.0',
  'Mozilla/5.0 (X11; Linux x86_64) HeadlessChrome/120.0.0.0 Safari/537.36',
  'Mozilla/5.0 Chrome-Lighthouse',
];

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

test('known bots get 204 No Content without touching Supabase on all three analytics POST routes', async () => {
  const routes = [
    { path: '/api/analytics/page', body: { path: '/', sid: 'bot-sid-1' } },
    { path: '/api/analytics/heartbeat', body: { path: '/', sid: 'bot-sid-1' } },
    { path: '/api/claim/funnel', body: { type: 'claim_registration_started', locationId: 'loc-1' } },
  ];

  for (const ua of BOT_AGENTS) {
    for (const route of routes) {
      const before = supabaseHits;
      const res = await httpRequest(appPort, 'POST', route.path, {
        headers: { 'User-Agent': ua },
        body: route.body,
      });
      assert.equal(res.status, 204, `${route.path} for ${ua}`);
      assert.equal(res.text, '', `empty body for ${ua}`);
      assert.equal(res.headers['cache-control'], 'no-store');
      assert.equal(supabaseHits, before, `no Supabase calls for ${ua} on ${route.path}`);
    }
  }
});

test('real browsers, empty UA, and in-app browsers are not blocked by analyticsBotGuard', async () => {
  const allowedAgents = [
    BROWSER_UA,
    '',
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile/15E148 [FBAN/FBIOS;FBAV/440.0.0]',
    'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Mobile Safari/537.36 Instagram 300.0.0.0',
    'Viber/1.0',
  ];

  for (const ua of allowedAgents) {
    const headers = ua ? { 'User-Agent': ua } : {};
    const page = await httpRequest(appPort, 'POST', '/api/analytics/page', {
      headers,
      body: { path: '/', sid: 'human-sid-1' },
    });
    assert.equal(page.status, 200, `page for ${ua || 'empty'}`);
    assert.equal(JSON.parse(page.text).ok, true);

    const hb = await httpRequest(appPort, 'POST', '/api/analytics/heartbeat', {
      headers,
      body: { path: '/', sid: 'human-sid-1' },
    });
    assert.equal(hb.status, 200, `heartbeat for ${ua || 'empty'}`);
    assert.equal(JSON.parse(hb.text).ok, true);

    const funnel = await httpRequest(appPort, 'POST', '/api/claim/funnel', {
      headers,
      body: { type: 'claim_registration_started', locationId: 'loc-1' },
    });
    assert.equal(funnel.status, 200, `funnel for ${ua || 'empty'}`);
    assert.equal(JSON.parse(funnel.text).ok, true);
  }
});

function runClientAnalytics({ userAgent, webdriver } = {}) {
  const source = fs.readFileSync(path.join(ROOT, 'public/mf-analytics.js'), 'utf8');
  const sent = [];
  const intervals = [];
  const storage = new Map();
  const session = new Map();

  const makeStorage = (map) => ({
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  });

  const sandbox = {
    window: {
      location: { pathname: '/', search: '', hash: '', host: 'www.mapfix.com.ua', origin: 'https://www.mapfix.com.ua', protocol: 'https:' },
      history: { replaceState: () => {} },
      crypto: { randomUUID: () => '11111111-2222-4333-8444-555555555555' },
    },
    document: {
      cookie: '',
      referrer: '',
      visibilityState: 'visible',
      addEventListener: () => {},
    },
    navigator: {
      userAgent: userAgent === undefined ? BROWSER_UA : userAgent,
      webdriver: !!webdriver,
      sendBeacon: (url, blob) => {
        sent.push({ via: 'sendBeacon', url, blob });
        return true;
      },
    },
    crypto: { randomUUID: () => '11111111-2222-4333-8444-555555555555' },
    Blob: function Blob(parts) {
      this.parts = parts;
    },
    fetch: (url, opts) => {
      sent.push({ via: 'fetch', url, body: opts && opts.body });
      return Promise.resolve({ ok: true });
    },
    localStorage: makeStorage(storage),
    sessionStorage: makeStorage(session),
    URLSearchParams,
    URL,
    Intl,
    setInterval: (fn, ms) => {
      intervals.push({ fn, ms });
      return intervals.length;
    },
  };
  sandbox.window.navigator = sandbox.navigator;

  vm.runInContext(source, vm.createContext(sandbox), { filename: 'mf-analytics.js' });
  return { sandbox, sent, intervals };
}

test('client mf-analytics skips page/heartbeat and 30s interval for webdriver and bot UAs', () => {
  const wd = runClientAnalytics({ webdriver: true });
  assert.equal(wd.sent.length, 0);
  assert.equal(wd.intervals.length, 0);
  assert.ok(wd.sandbox.window.MapfixAnalytics);
  wd.sandbox.window.MapfixAnalytics.page('/');
  wd.sandbox.window.MapfixAnalytics.heartbeat();
  assert.equal(wd.sent.length, 0);

  const bot = runClientAnalytics({ userAgent: 'meta-webindexer/1.1' });
  assert.equal(bot.sent.length, 0);
  assert.equal(bot.intervals.length, 0);
  assert.ok(bot.sandbox.window.MapfixAnalytics);
  bot.sandbox.window.MapfixAnalytics.setNotrack(true);
  assert.equal(bot.sandbox.window.MapfixAnalytics.notrack, true);

  const human = runClientAnalytics({ userAgent: BROWSER_UA, webdriver: false });
  assert.equal(human.sent.length, 2);
  assert.equal(human.sent[0].url, '/api/analytics/page');
  assert.equal(human.sent[1].url, '/api/analytics/heartbeat');
  assert.equal(human.intervals.length, 1);
  assert.equal(human.intervals[0].ms, 30000);
});

test('register.html fallback blocks claim_registration_started for webdriver and bots', () => {
  const html = fs.readFileSync(path.join(ROOT, 'public/register.html'), 'utf8');
  assert.match(html, /\/mf-analytics\.js\?v=4/);
  assert.match(html, /navigator\.webdriver\s*===\s*true/);
  assert.match(html, /meta-webindexer/);
});

test('robots.txt keeps wildcard group and adds meta-webindexer rules', async () => {
  const res = await httpRequest(appPort, 'GET', '/robots.txt');
  assert.equal(res.status, 200);
  const text = res.text;
  assert.match(text, /User-agent: \*\r?\nAllow: \/\r?\nDisallow: \/api\//);
  assert.match(
    text,
    /User-agent: meta-webindexer\r?\nAllow: \/\r?\nDisallow: \/api\/\r?\nDisallow: \/register\.html\r?\nDisallow: \/login\.html/
  );
  assert.match(text, /Host: /);
  assert.match(text, /Sitemap: .+\/sitemap\.xml/);
});

test('Googlebot, Viber/1.0 and facebookexternalhit still receive public home page', async () => {
  for (const ua of [
    'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
    'Viber/1.0',
    'facebookexternalhit/1.1',
  ]) {
    const res = await httpRequest(appPort, 'GET', '/', { headers: { 'User-Agent': ua } });
    assert.equal(res.status, 200, ua);
    assert.match(res.headers['content-type'] || '', /text\/html/);
  }
});

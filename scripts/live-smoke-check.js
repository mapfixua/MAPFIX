'use strict';

const BASE_URL = (process.env.MAPFIX_BASE_URL || 'https://www.mapfix.com.ua').replace(/\/+$/, '');
const TIMEOUT_MS = Number(process.env.SMOKE_TIMEOUT_MS || 15000);
const CONTROL_CARD_ID = 'loc-imp-8956ca0b';

const REQUIRED_CATEGORIES = [
  'beauty',
  'auto',
  'repair',
  'pets',
  'home',
  'education',
  'sport',
  'rental',
  'medical',
  'food',
  'furniture',
  'legal',
  'events',
  'it',
];

const REQUIRED_SUBCATS = {
  beauty: ['nails', 'barber', 'hair'],
  auto: ['tyres', 'auto_repair'],
  home: ['plumber', 'electrician'],
  legal: ['notary', 'lawyer'],
  events: ['photo_video'],
  it: ['sysadmin', 'wifi'],
};

async function fetchWithTimeout(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    return await fetch(url, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent': 'MapfixLiveSmokeBot/1.0 (+https://www.mapfix.com.ua)',
      },
    });
  } finally {
    clearTimeout(timer);
  }
}

async function run() {
  const failures = [];
  const check = (ok, message) => {
    if (ok) {
      console.log(`OK: ${message}`);
    } else {
      console.error(`FAIL: ${message}`);
      failures.push(message);
    }
  };

  console.log(`Checking ${BASE_URL}`);

  // 1. GET / — 200 and Permissions-Policy includes microphone=(self)
  try {
    const res = await fetchWithTimeout(`${BASE_URL}/`);
    const policy = String(res.headers.get('permissions-policy') || '');
    check(res.status === 200, `GET / -> HTTP ${res.status}`);
    check(
      policy.includes('microphone=(self)') && !policy.includes('microphone=()'),
      `GET / Permissions-Policy="${policy}"`
    );
  } catch (err) {
    check(false, `GET / error: ${err.message}`);
  }

  // 2. GET /api/data — 200, 14 categories, required subcats, >1000 active locations
  let extraCardIds = [];
  try {
    const res = await fetchWithTimeout(`${BASE_URL}/api/data`);
    check(res.status === 200, `GET /api/data -> HTTP ${res.status}`);
    if (res.status === 200) {
      const data = await res.json();
      const catalog = data && data.masterCatalog ? data.masterCatalog : {};
      const missingCats = REQUIRED_CATEGORIES.filter((key) => !catalog[key]);
      check(
        missingCats.length === 0,
        missingCats.length === 0
          ? `catalog has all ${REQUIRED_CATEGORIES.length} required categories`
          : `catalog missing categories: ${missingCats.join(', ')}`
      );

      const missingSubs = [];
      for (const [cat, subs] of Object.entries(REQUIRED_SUBCATS)) {
        for (const sub of subs) {
          if (!catalog[cat]?.subcats?.[sub]) missingSubs.push(`${cat}.${sub}`);
        }
      }
      check(
        missingSubs.length === 0,
        missingSubs.length === 0
          ? 'catalog has all required subcategories (incl. beauty.barber, beauty.hair)'
          : `catalog missing subcategories: ${missingSubs.join(', ')}`
      );

      const active = (Array.isArray(data.mockLocations) ? data.mockLocations : []).filter(
        (loc) => loc && loc.id && !loc.deletedAt
      );
      check(active.length > 1000, `active locations count=${active.length} (expected > 1000)`);
      extraCardIds = active
        .map((loc) => loc.id)
        .filter((id) => id !== CONTROL_CARD_ID)
        .slice(0, 2);
    }
  } catch (err) {
    check(false, `GET /api/data error: ${err.message}`);
  }

  // 3. GET /sitemap.xml — 200 and >1000 /p/ links
  try {
    const res = await fetchWithTimeout(`${BASE_URL}/sitemap.xml`);
    const xml = await res.text();
    const cardLinks = (xml.match(/\/p\/[^<]+/g) || []).length;
    check(res.status === 200, `GET /sitemap.xml -> HTTP ${res.status}`);
    check(cardLinks > 1000, `sitemap /p/ links=${cardLinks} (expected > 1000)`);
  } catch (err) {
    check(false, `GET /sitemap.xml error: ${err.message}`);
  }

  // 4. Control cards — GET /p/loc-imp-8956ca0b + 2 active cards from /api/data
  const cardIds = [CONTROL_CARD_ID, ...extraCardIds];
  for (const id of cardIds) {
    try {
      const res = await fetchWithTimeout(`${BASE_URL}/p/${encodeURIComponent(id)}`);
      check(res.status === 200, `GET /p/${id} -> HTTP ${res.status}`);
    } catch (err) {
      check(false, `GET /p/${id} error: ${err.message}`);
    }
  }

  if (failures.length > 0) {
    console.error(`\nLive smoke check FAILED (${failures.length} issue(s)):`);
    for (const f of failures) console.error(` - ${f}`);
    process.exit(1);
  }

  console.log('\nLive smoke check PASSED.');
}

run().catch((err) => {
  console.error('Live smoke check crashed:', err);
  process.exit(1);
});

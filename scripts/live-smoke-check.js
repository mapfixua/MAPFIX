'use strict';

const { localRankSearch } = require('../search-ai.js');
const phraseDict = require('../public/js/phrase-dict.js');
const {
  loadCatalogBaseline,
  catalogContractStats,
  catalogHasBaseline,
} = require('../catalog-baseline.js');

const BASE_URL = (process.env.MAPFIX_BASE_URL || 'https://www.mapfix.com.ua').replace(/\/+$/, '');
const TIMEOUT_MS = Number(process.env.SMOKE_TIMEOUT_MS || 15000);
const ALLOW_STALE_CATALOG_ON_PUSH = process.env.ALLOW_STALE_CATALOG_ON_PUSH === '1';
const CONTROL_CARD_ID = 'loc-imp-8956ca0b';
const CATALOG_BASELINE = loadCatalogBaseline();
const CATALOG_BASELINE_STATS = catalogContractStats(CATALOG_BASELINE);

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
  const warnings = [];
  let homeMicOk = false;

  const check = (ok, message) => {
    if (ok) {
      console.log(`OK: ${message}`);
    } else {
      console.error(`FAIL: ${message}`);
      failures.push(message);
    }
  };

  const checkCatalog = (ok, message) => {
    if (ok) {
      console.log(`OK: ${message}`);
    } else if (ALLOW_STALE_CATALOG_ON_PUSH && homeMicOk) {
      console.warn(`WARN (stale cache allowed on push): ${message}`);
      warnings.push(message);
    } else {
      console.error(`FAIL: ${message}`);
      failures.push(message);
    }
  };

  console.log(
    `Checking ${BASE_URL}${ALLOW_STALE_CATALOG_ON_PUSH ? ' (ALLOW_STALE_CATALOG_ON_PUSH=1)' : ''}`
  );

  // 1. GET / — 200 and Permissions-Policy includes microphone=(self)
  try {
    const res = await fetchWithTimeout(`${BASE_URL}/`);
    const policy = String(res.headers.get('permissions-policy') || '');
    homeMicOk = res.status === 200 && policy.includes('microphone=(self)') && !policy.includes('microphone=()');
    check(res.status === 200, `GET / -> HTTP ${res.status}`);
    check(
      policy.includes('microphone=(self)') && !policy.includes('microphone=()'),
      `GET / Permissions-Policy="${policy}"`
    );
  } catch (err) {
    check(false, `GET / error: ${err.message}`);
  }

  // 2. GET /api/data — 200, full catalog baseline (14 cats / 117 subcats / every service), barber/hair names & tags, >1000 active locations
  let extraCardIds = [];
  let liveCatalog = null;
  try {
    const res = await fetchWithTimeout(`${BASE_URL}/api/data`);
    check(res.status === 200, `GET /api/data -> HTTP ${res.status}`);
    if (res.status === 200) {
      const data = await res.json();
      const catalog = data && data.masterCatalog ? data.masterCatalog : {};
      liveCatalog = catalog;

      const baselineCheck = catalogHasBaseline(catalog, CATALOG_BASELINE);
      checkCatalog(
        baselineCheck.ok,
        baselineCheck.ok
          ? `catalog has all baseline entries (${CATALOG_BASELINE_STATS.categories} categories, ${CATALOG_BASELINE_STATS.subcategories} subcategories, ${CATALOG_BASELINE_STATS.items} services)`
          : baselineCheck.message
      );

      const barber = catalog.beauty?.subcats?.barber;
      const hair = catalog.beauty?.subcats?.hair;
      const barberName = String(barber?.name || '');
      const hairName = String(hair?.name || '');
      const barberTags = Array.isArray(barber?.tags) ? barber.tags : [];
      const hairTags = Array.isArray(hair?.tags) ? hair.tags : [];

      checkCatalog(
        barberName.includes('Чоловіча стрижка'),
        `beauty.barber name="${barberName}" (expected to include "Чоловіча стрижка")`
      );
      checkCatalog(
        hairName.includes('Перукарня') || hairName.includes('Жіноча стрижка'),
        `beauty.hair name="${hairName}" (expected to include "Перукарня" or "Жіноча стрижка")`
      );
      checkCatalog(
        barberTags.includes('перукар'),
        `beauty.barber tags include "перукар"`
      );
      checkCatalog(
        hairTags.includes('перукар'),
        `beauty.hair tags include "перукар"`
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

  // 3. Search checks over live /api/data via search-ai.js and phrase-dict.js
  if (liveCatalog) {
    const searchChecks = [
      { query: 'чоловіча стрижка', expected: [['beauty', 'barber']], phrase: ['beauty', 'barber'] },
      { query: 'перукар', expected: [['beauty', 'barber'], ['beauty', 'hair']], phrase: null },
      { query: 'перукарня', expected: [['beauty', 'barber'], ['beauty', 'hair']], phrase: null },
      { query: 'сантехнік', expected: [['home', 'plumber']], phrase: ['home', 'plumber'] },
    ];

    for (const item of searchChecks) {
      try {
        const ranked = localRankSearch(item.query, liveCatalog, 12);
        const nonEmpty = ranked.length > 0;
        const missingTargets = item.expected.filter(
          ([cat, sub]) => !ranked.some((r) => r.category === cat && r.subcategory === sub)
        );
        checkCatalog(
          nonEmpty && missingTargets.length === 0,
          nonEmpty && missingTargets.length === 0
            ? `search "${item.query}" matched ${item.expected.map((p) => p.join('/')).join(' & ')}`
            : `search "${item.query}" missing ${missingTargets.map((p) => p.join('/')).join(', ') || 'any results'}`
        );
        if (item.phrase) {
          const hit = phraseDict.resolve(item.query);
          checkCatalog(
            Boolean(hit && hit.cat === item.phrase[0] && hit.sub === item.phrase[1]),
            `phrase-dict "${item.query}" -> ${hit ? `${hit.cat}/${hit.sub}` : 'null'} (expected ${item.phrase.join('/')})`
          );
        }
      } catch (err) {
        check(false, `search "${item.query}" error: ${err.message}`);
      }
    }
  }

  // 4. Live beauty category pages
  for (const pagePath of ['/kyiv/beauty/barber', '/kyiv/beauty/hair']) {
    try {
      const res = await fetchWithTimeout(`${BASE_URL}${pagePath}`);
      check(res.status === 200, `GET ${pagePath} -> HTTP ${res.status}`);
    } catch (err) {
      check(false, `GET ${pagePath} error: ${err.message}`);
    }
  }

  // 5. GET /sitemap.xml — 200 and >1000 /p/ links
  try {
    const res = await fetchWithTimeout(`${BASE_URL}/sitemap.xml`);
    const xml = await res.text();
    const cardLinks = (xml.match(/\/p\/[^<]+/g) || []).length;
    check(res.status === 200, `GET /sitemap.xml -> HTTP ${res.status}`);
    check(cardLinks > 1000, `sitemap /p/ links=${cardLinks} (expected > 1000)`);
  } catch (err) {
    check(false, `GET /sitemap.xml error: ${err.message}`);
  }

  // 6. Control cards — GET /p/loc-imp-8956ca0b + 2 active cards from /api/data
  const cardIds = [CONTROL_CARD_ID, ...extraCardIds];
  for (const id of cardIds) {
    try {
      const res = await fetchWithTimeout(`${BASE_URL}/p/${encodeURIComponent(id)}`);
      check(res.status === 200, `GET /p/${id} -> HTTP ${res.status}`);
    } catch (err) {
      check(false, `GET /p/${id} error: ${err.message}`);
    }
  }

  if (warnings.length > 0) {
    console.warn(`\nLive smoke check completed with ${warnings.length} stale-cache warning(s).`);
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

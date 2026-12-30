'use strict';

require('./env.js');

const test = require('node:test');
const assert = require('node:assert/strict');
const { loadMasterCatalog, validateCatalogHierarchy } = require('../catalog-data.js');
const { mergeCatalog } = require('../catalog-store.js');
const { localRankSearch } = require('../search-ai.js');
const {
  loadCatalogBaseline,
  extractCatalogContract,
  catalogContractStats,
  catalogHasBaseline,
  seedCatalogMatchesBaseline,
} = require('../catalog-baseline.js');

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

const catalog = loadMasterCatalog();
const baseline = loadCatalogBaseline();

function cloneCatalog(source) {
  return JSON.parse(JSON.stringify(source));
}

function assertCatalogHasBaseline(masterCatalog, label) {
  const result = catalogHasBaseline(masterCatalog, baseline);
  assert.equal(result.ok, true, `${label}: ${result.message}`);
}

test('committed catalog baseline locks 14 categories, 117 subcategories, and every service', () => {
  const stats = catalogContractStats(baseline);
  assert.equal(stats.categories, 14);
  assert.equal(stats.subcategories, 117);
  assert.equal(stats.items, 577);
  assert.deepEqual(Object.keys(baseline.categories), REQUIRED_CATEGORIES);
  assert.equal(baseline.stats.categories, 14);
  assert.equal(baseline.stats.subcategories, 117);
  assert.equal(baseline.stats.items, 577);
});

test('data.json masterCatalog matches the full catalog baseline', () => {
  for (const catKey of REQUIRED_CATEGORIES) {
    assert.ok(catalog[catKey], `missing category ${catKey}`);
    assert.ok(String(catalog[catKey].name || '').trim(), `empty name for ${catKey}`);
    assert.ok(catalog[catKey].subcats && typeof catalog[catKey].subcats === 'object', `missing subcats for ${catKey}`);
  }

  assertCatalogHasBaseline(catalog, 'data.json');
  assert.equal(
    seedCatalogMatchesBaseline(catalog, baseline),
    true,
    'data.json masterCatalog drifted from catalog-baseline.json; regenerate with node scripts/generate-catalog-baseline.js after an intentional catalog change'
  );

  const extracted = extractCatalogContract(catalog);
  assert.deepEqual(catalogContractStats(extracted), { categories: 14, subcategories: 117, items: 577 });

  const restoredCheck = validateCatalogHierarchy({
    legal: catalog.legal,
    events: catalog.events,
    it: catalog.it,
  });
  assert.equal(restoredCheck.ok, true, restoredCheck.errors.join('; '));
});

test('removing any baseline category, subcategory, or service fails with a clear name', () => {
  const withoutCategory = cloneCatalog(catalog);
  delete withoutCategory.legal;
  const missingCategory = catalogHasBaseline(withoutCategory, baseline);
  assert.equal(missingCategory.ok, false);
  assert.match(missingCategory.message, /categories: legal/);

  const withoutSubcat = cloneCatalog(catalog);
  delete withoutSubcat.legal.subcats.realtor;
  const missingSubcat = catalogHasBaseline(withoutSubcat, baseline);
  assert.equal(missingSubcat.ok, false);
  assert.match(missingSubcat.message, /subcategories: legal\.realtor/);

  const withoutEventSubcat = cloneCatalog(catalog);
  delete withoutEventSubcat.events.subcats.balloons;
  const missingEventSubcat = catalogHasBaseline(withoutEventSubcat, baseline);
  assert.equal(missingEventSubcat.ok, false);
  assert.match(missingEventSubcat.message, /subcategories: events\.balloons/);

  const withoutItem = cloneCatalog(catalog);
  const removedName = withoutItem.beauty.subcats.nails.items[0].name;
  withoutItem.beauty.subcats.nails.items.shift();
  const missingItem = catalogHasBaseline(withoutItem, baseline);
  assert.equal(missingItem.ok, false);
  assert.ok(
    missingItem.message.includes(`services: beauty.nails: ${removedName}`),
    missingItem.message
  );
});

test('extra admin subcategories and services do not fail the baseline lock', () => {
  const liveLike = cloneCatalog(catalog);
  liveLike.repair.subcats['ремонт_електроприладів'] = {
    name: 'Ремонт електроприладів',
    tags: ['ремонт електроприладів'],
    items: [{ name: 'Діагностика плати', price: 'від 300 грн' }],
  };
  liveLike.beauty.subcats.nails.items.push({ name: 'Адмінський spa-манікюр', price: 'від 700 грн' });
  assertCatalogHasBaseline(liveLike, 'live-like catalog with admin extras');
});

test('beauty.barber and beauty.hair have clear names and shared hairdresser tags', () => {
  const barber = catalog.beauty.subcats.barber;
  const hair = catalog.beauty.subcats.hair;
  assert.equal(barber.name, 'Чоловіча стрижка / Барбершоп');
  assert.equal(hair.name, 'Перукарня / Жіноча стрижка');

  for (const tag of ['чоловіча стрижка', 'чоловіча перукарня', 'барбершоп', 'перукар', 'перукарня', 'стрижка']) {
    assert.ok(barber.tags.includes(tag), `beauty.barber missing tag "${tag}"`);
  }
  for (const tag of ['перукар', 'перукарня', 'жіноча стрижка', 'стрижка']) {
    assert.ok(hair.tags.includes(tag), `beauty.hair missing tag "${tag}"`);
  }
});

test('critical search queries resolve to expected categories and never return empty', () => {
  const cases = [
    ['чоловіча стрижка', 'beauty', 'barber'],
    ['чоловічий перукар', 'beauty', 'barber'],
    ['чоловіча перукарня', 'beauty', 'barber'],
    ['барбер', 'beauty', 'barber'],
    ['барбершоп', 'beauty', 'barber'],
    ['манікюр', 'beauty', 'nails'],
    ['сантехнік', 'home', 'plumber'],
    ['електрик', 'home', 'electrician'],
    ['СТО', 'auto', 'auto_repair'],
    ['нотаріус', 'legal', 'notary'],
    ['фотограф', 'events', 'photo'],
  ];

  for (const [query, expectedCat, expectedSub] of cases) {
    const ranked = localRankSearch(query, catalog, 8);
    assert.ok(ranked.length > 0, `empty search results for "${query}"`);
    assert.ok(
      ranked.some((r) => r.category === expectedCat && r.subcategory === expectedSub),
      `expected "${query}" to match ${expectedCat}/${expectedSub}, got: ${JSON.stringify(ranked.slice(0, 4))}`
    );
  }

  for (const generalQuery of ['перукар', 'перукарня', 'стрижка']) {
    const ranked = localRankSearch(generalQuery, catalog, 12);
    assert.ok(ranked.length > 0, `empty search results for "${generalQuery}"`);
    assert.ok(
      ranked.some((r) => r.category === 'beauty' && r.subcategory === 'hair'),
      `expected "${generalQuery}" to include beauty/hair`
    );
    assert.ok(
      ranked.some((r) => r.category === 'beauty' && r.subcategory === 'barber'),
      `expected "${generalQuery}" to include beauty/barber`
    );
  }
});

test('mergeCatalog upgrades deprecated barber/hair names from old Supabase snapshot while keeping custom edits', () => {
  const oldSnapshot = cloneCatalog(catalog);
  delete oldSnapshot.legal;
  delete oldSnapshot.events;
  delete oldSnapshot.it;
  oldSnapshot.beauty.subcats.barber.name = 'Чоловічий зал / Барбершоп';
  oldSnapshot.beauty.subcats.hair.name = 'Жіночий зал (Волосся)';
  oldSnapshot.home.subcats.plumber.name = 'Мій кастомний сантехнік';
  oldSnapshot.repair.subcats['ремонт_електроприладів'] = {
    name: 'Ремонт електроприладів',
    tags: ['ремонт електроприладів'],
    items: [{ name: 'Діагностика плати', price: 'від 300 грн' }],
  };
  oldSnapshot.beauty.subcats.nails.items.push({ name: 'Адмінський spa-манікюр', price: 'від 700 грн' });

  assert.equal(Object.keys(oldSnapshot).length, 11);

  const merged = mergeCatalog(catalog, oldSnapshot);
  assert.equal(Object.keys(merged).length, 14);
  for (const catKey of REQUIRED_CATEGORIES) {
    assert.ok(merged[catKey], `merged catalog missing ${catKey}`);
  }
  assert.equal(merged.beauty.subcats.barber.name, 'Чоловіча стрижка / Барбершоп');
  assert.equal(merged.beauty.subcats.hair.name, 'Перукарня / Жіноча стрижка');
  assert.equal(merged.home.subcats.plumber.name, 'Мій кастомний сантехнік');
  assert.ok(merged.repair.subcats['ремонт_електроприладів'], 'admin subcategory must survive merge');
  assert.ok(
    merged.beauty.subcats.nails.items.some((item) => item.name === 'Адмінський spa-манікюр'),
    'admin service must survive merge'
  );
  assertCatalogHasBaseline(merged, 'mergeCatalog(old 11-category snapshot)');
});

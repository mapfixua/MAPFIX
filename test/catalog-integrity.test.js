'use strict';

require('./env.js');

const test = require('node:test');
const assert = require('node:assert/strict');
const { loadMasterCatalog, validateCatalogHierarchy } = require('../catalog-data.js');
const { mergeCatalog } = require('../catalog-store.js');
const { localRankSearch } = require('../search-ai.js');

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
  beauty: ['nails', 'barber', 'hair', 'brows', 'massage', 'cosmetology', 'makeup', 'depilation', 'permanent_makeup'],
  auto: ['tyres', 'wash', 'maintenance', 'auto_repair', 'auto_electric', 'auto_ac', 'auto_glass', 'body_paint', 'tow'],
  repair: ['shoes', 'atelier', 'keys', 'phones', 'computers', 'appliances', 'watches_jewelry'],
  pets: ['grooming', 'vet', 'pet_hotel', 'training'],
  home: ['electrician', 'plumber', 'handyman', 'cleaning', 'ac_climate', 'gas_appliances', 'renovation', 'locksmith'],
  education: ['languages', 'kids_clubs', 'creative', 'tutoring', 'it_courses', 'driving', 'dance'],
  sport: ['rent', 'fitness', 'sections', 'martial', 'swimming', 'outdoor'],
  rental: ['housing', 'tools', 'equipment', 'vehicles', 'spaces', 'events', 'photo_video', 'construction'],
  medical: ['dentistry', 'therapy', 'diagnostics', 'physiotherapy', 'psychology', 'medical_massage', 'aesthetic_medicine', 'ophthalmology', 'ent', 'pediatrics', 'dermatology', 'wellness'],
  food: ['cakes', 'bakery', 'semifinished', 'lunch_delivery', 'marshmallow', 'gift_boxes', 'catering', 'chocolate', 'preserves', 'healthy'],
  furniture: ['custom_furniture', 'assembly', 'kitchen', 'wardrobes', 'upholstery', 'restoration', 'installation', 'office', 'mattress_soft', 'delivery'],
  legal: ['notary', 'lawyer', 'advocate', 'accountant', 'insurance'],
  events: ['photo', 'photo_video', 'video', 'host', 'musicians', 'florist', 'party'],
  it: ['sysadmin', 'wifi', 'websites', 'smart_tv', 'data_recovery', 'digital_help'],
};

const catalog = loadMasterCatalog();

test('masterCatalog has all 14 required categories and valid structure', () => {
  for (const catKey of REQUIRED_CATEGORIES) {
    assert.ok(catalog[catKey], `missing category ${catKey}`);
    assert.ok(String(catalog[catKey].name || '').trim(), `empty name for ${catKey}`);
    assert.ok(catalog[catKey].subcats && typeof catalog[catKey].subcats === 'object', `missing subcats for ${catKey}`);
  }

  for (const [catKey, subKeys] of Object.entries(REQUIRED_SUBCATS)) {
    for (const subKey of subKeys) {
      const sub = catalog[catKey].subcats[subKey];
      assert.ok(sub, `missing subcategory ${catKey}.${subKey}`);
      assert.ok(String(sub.name || '').trim(), `empty name for ${catKey}.${subKey}`);
      assert.ok(Array.isArray(sub.tags) && sub.tags.length > 0, `empty tags for ${catKey}.${subKey}`);
      assert.ok(Array.isArray(sub.items) && sub.items.length > 0, `empty items for ${catKey}.${subKey}`);
      for (const item of sub.items) {
        assert.ok(String(item?.name || '').trim(), `empty item name in ${catKey}.${subKey}`);
      }
    }
  }

  const restoredCheck = validateCatalogHierarchy({
    legal: catalog.legal,
    events: catalog.events,
    it: catalog.it,
  });
  assert.equal(restoredCheck.ok, true, restoredCheck.errors.join('; '));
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
  const oldSnapshot = JSON.parse(JSON.stringify(catalog));
  delete oldSnapshot.legal;
  delete oldSnapshot.events;
  delete oldSnapshot.it;
  oldSnapshot.beauty.subcats.barber.name = 'Чоловічий зал / Барбершоп';
  oldSnapshot.beauty.subcats.hair.name = 'Жіночий зал (Волосся)';
  oldSnapshot.home.subcats.plumber.name = 'Мій кастомний сантехнік';

  assert.equal(Object.keys(oldSnapshot).length, 11);

  const merged = mergeCatalog(catalog, oldSnapshot);
  assert.equal(Object.keys(merged).length, 14);
  for (const catKey of REQUIRED_CATEGORIES) {
    assert.ok(merged[catKey], `merged catalog missing ${catKey}`);
  }
  assert.equal(merged.beauty.subcats.barber.name, 'Чоловіча стрижка / Барбершоп');
  assert.equal(merged.beauty.subcats.hair.name, 'Перукарня / Жіноча стрижка');
  assert.equal(merged.home.subcats.plumber.name, 'Мій кастомний сантехнік');
});

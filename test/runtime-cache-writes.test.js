'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const cache = require('../data-snapshot-cache.js');
const budget = require('../egress-budget.js');

test('catalog snapshots gzip round-trip and still read a legacy uncompressed object', () => {
  const catalog = {
    mockLocations: Array.from({ length: 40 }, (_, i) => ({
      id: `loc-${i}`,
      title: 'Майстер на карті MapFix',
      phone: '+380441112233',
      address: 'вулиця Тестова, 1, Київ',
    })),
    masterCatalog: { home: { name: 'Дім' } },
  };
  const packed = cache.packSnapshot(catalog, 1_700_000_000_000);
  assert.equal(packed.__gz, 1);
  assert.equal(typeof packed.b64, 'string');
  assert.ok(packed.b64.length < JSON.stringify(catalog).length);
  const restored = cache.unpackSnapshot(packed);
  assert.equal(restored.mockLocations[0].id, 'loc-0');
  assert.equal(restored.savedAt, 1_700_000_000_000);
  const legacy = cache.unpackSnapshot(catalog);
  assert.equal(legacy.mockLocations[0].title, 'Майстер на карті MapFix');
  assert.equal(cache.PUBLIC_TTL_SEC, 3600);
});

test('last-good catalog writes wait 12 hours', () => {
  const now = 1_800_000_000_000;
  assert.equal(cache.LAST_GOOD_MIN_INTERVAL_MS, 12 * 60 * 60 * 1000);
  assert.equal(cache.shouldWriteLastGood(0, now), true);
  assert.equal(cache.shouldWriteLastGood(now - 60 * 60 * 1000, now), false);
  assert.equal(cache.shouldWriteLastGood(now - 12 * 60 * 60 * 1000, now), true);
});

test('egress counter flushes to runtime cache at most once a minute', () => {
  assert.equal(budget.FLUSH_MS, 60000);
});

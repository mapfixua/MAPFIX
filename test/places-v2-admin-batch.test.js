'use strict';

require('./env.js');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  normalizeCandidateWave,
  parseCandidateIds,
  extractCandidateList,
  prepareCandidateBatch,
} = require('../places-v2-batch.js');

const sampleId = 'c864186d-b0df-4049-8a2a-ba6c853a100c';
const sampleId2 = '17710f4c-a610-4443-9345-75617bd8fee4';

test('wave names keep osm-2026-12 and only fold a single Google letter', () => {
  assert.equal(normalizeCandidateWave('osm-2026-12'), 'osm-2026-12');
  assert.equal(normalizeCandidateWave('  wave-1  '), 'wave-1');
  assert.equal(normalizeCandidateWave('a'), 'A');
  assert.equal(normalizeCandidateWave('A'), 'A');
});

test('candidate IDs parse from JSON, commas, and new lines without duplicates', () => {
  const json = parseCandidateIds(`["${sampleId}", "${sampleId2}", "${sampleId}"]`);
  assert.equal(json.ok, true);
  assert.deepEqual(json.ids, [sampleId, sampleId2]);

  const lines = parseCandidateIds(`${sampleId},\n${sampleId2}\n${sampleId}`);
  assert.deepEqual(lines.ids, [sampleId, sampleId2]);

  const mixed = parseCandidateIds([sampleId, 'not-an-id', sampleId2]);
  assert.deepEqual(mixed.ids, [sampleId, sampleId2]);
  assert.deepEqual(mixed.invalid, ['not-an-id']);
});

test('JSON batch becomes pending candidates and re-runs live dedup', () => {
  const extracted = extractCandidateList({
    wave: 'osm-2026-12',
    candidates: [
      {
        place_id: 'osm:node/1',
        proposed_title: 'Нова майстерня',
        proposed_lat: 50.45,
        proposed_lng: 30.52,
        proposed_cat: 'repair',
      },
      {
        placeId: 'osm:node/2',
        title: 'Novix',
        lat: 50.49,
        lng: 30.33,
        phone: '+380671112233',
      },
    ],
  });
  const prepared = prepareCandidateBatch(extracted.candidates, {
    wave: extracted.wave,
    locations: [
      {
        id: 'loc-novix',
        title: 'Novix',
        phone: '+380671112233',
        lat: 50.49,
        lng: 30.33,
      },
    ],
  });
  assert.equal(prepared.ok, true);
  assert.equal(prepared.wave, 'osm-2026-12');
  assert.equal(prepared.candidates.length, 2);
  assert.equal(prepared.candidates[0].status, 'pending');
  assert.equal(prepared.candidates[0].dedup_status, 'new');
  assert.equal(prepared.candidates[1].status, 'pending');
  assert.match(prepared.candidates[1].dedup_status, /^duplicate_of /);
  assert.equal(prepared.candidates[1].needs_review, true);
});

test('batch import rejects a missing wave and incomplete rows', () => {
  const missingWave = prepareCandidateBatch(
    [{ place_id: 'osm:node/1', proposed_title: 'X', proposed_lat: 50.45, proposed_lng: 30.52 }],
    { wave: '' }
  );
  assert.equal(missingWave.ok, false);

  const prepared = prepareCandidateBatch(
    [{ place_id: 'osm:node/1', proposed_title: 'X' }],
    { wave: 'wave-2' }
  );
  assert.equal(prepared.ok, true);
  assert.equal(prepared.candidates.length, 0);
  assert.equal(prepared.invalid.length, 1);
});

test('admin import v2 UI can pick any wave and act on an exact ID list', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'public/admin.html'), 'utf8');
  const js = fs.readFileSync(path.join(__dirname, '..', 'public/admin-places-v2.js'), 'utf8');
  const routes = fs.readFileSync(path.join(__dirname, '..', 'routes/places-v2-admin.js'), 'utf8');
  const store = fs.readFileSync(path.join(__dirname, '..', 'import-candidates-store.js'), 'utf8');

  assert.match(html, /id="placesV2IdList"/);
  assert.match(html, /Схвалити за списком ID/);
  assert.match(html, /Опублікувати за списком ID/);
  assert.match(html, /id="placesV2ImportBatch"/);
  assert.match(html, /id="placesV2CopyCreatedIds"/);
  assert.match(js, /\/api\/admin\/places-v2\/waves/);
  assert.match(js, /JSON\.stringify\(\{ ids \}\)/);
  assert.match(js, /\/api\/admin\/places-v2\/import-batch/);
  assert.match(js, /created_location_ids/);
  assert.doesNotMatch(js, /placesV2ApproveIds[\s\S]{0,400}wave/);

  assert.match(routes, /app\.get\('\/api\/admin\/places-v2\/waves', requireAuth, requireAdmin/);
  assert.match(routes, /app\.post\('\/api\/admin\/places-v2\/import-batch', requireAuth, requireAdmin/);
  assert.match(routes, /created_location_ids/);
  assert.doesNotMatch(routes, /req\.query\.wave \? String\(req\.query\.wave\)\.toUpperCase/);
  assert.match(store, /select\(WAVE_COLUMNS\)/);
  assert.match(store, /select\(select\)/);
  assert.doesNotMatch(store, /listImportCandidateWaves[\s\S]{0,400}select\('\*'\)/);
  assert.doesNotMatch(store, /getImportCandidatesByIds[\s\S]{0,500}select\('\*'\)/);
});

'use strict';

require('./env.js');
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');

const { supabaseClient } = require('../supabaseClient.js');
const {
  fetchLocationsFromSupabase,
  fetchMapLocationsFromSupabase,
  fetchLocationSitemapRows,
} = require('../locations-store.js');
const app = require('../server.js');

function request(port, urlPath) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { hostname: '127.0.0.1', port, path: urlPath, method: 'GET' },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          resolve({
            status: res.statusCode,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      }
    );
    req.on('error', reject);
    req.end();
  });
}

function buildSampleLocations(activeCount, deletedCount) {
  const rows = [];
  for (let i = 1; i <= activeCount; i += 1) {
    const id = `loc-pag-${String(i).padStart(4, '0')}`;
    rows.push({
      id,
      provider_id: null,
      lat: 50.45 + (i % 50) * 0.001,
      lng: 30.36 + (i % 50) * 0.001,
      cat: 'home',
      title: `Майстер Пагінації ${i}`,
      text: `Перевірений сервіс ${i} у Святошинському районі Києва`,
      rating: 4.9,
      reviews_count: 2,
      open_status: 'open',
      working_hours: '09:00-19:00',
      phone: '+380671234567',
      address: `вул. Тестова ${i}, Київ`,
      schedule: {},
      subcats: ['plumber'],
      custom_subcats: [],
      prices: {},
      reviews: [],
      views: i,
      photos: [],
      import_source: null,
      claimed_at: null,
      claim_method: null,
      deleted_at: null,
      deleted_reason: null,
      google_place_id: null,
      business_status: null,
      last_review_at: null,
      review_dates: [],
      updated_at: '2026-12-01T10:00:00.000Z',
      created_at: '2026-11-01T10:00:00.000Z',
    });
  }
  for (let j = 1; j <= deletedCount; j += 1) {
    const id = `loc-pag-del-${String(j).padStart(2, '0')}`;
    rows.push({
      id,
      provider_id: null,
      lat: 50.46,
      lng: 30.38,
      cat: 'home',
      title: `Видалена Картка ${j}`,
      text: 'Видалено',
      rating: 0,
      reviews_count: 0,
      open_status: 'open',
      working_hours: '',
      phone: '',
      address: 'Київ',
      schedule: {},
      subcats: ['plumber'],
      custom_subcats: [],
      prices: {},
      reviews: [],
      views: 0,
      photos: [],
      import_source: null,
      claimed_at: null,
      claim_method: null,
      deleted_at: '2026-12-02T10:00:00.000Z',
      deleted_reason: 'trash',
      google_place_id: null,
      business_status: null,
      last_review_at: null,
      review_dates: [],
      updated_at: '2026-12-02T10:00:00.000Z',
      created_at: '2026-11-01T10:00:00.000Z',
    });
  }
  return rows;
}

function createSupabaseFromMock(allRows, { maxServerBatch = 700, failOnSecondPage = false } = {}) {
  const sorted = [...allRows].sort((a, b) => String(a.id).localeCompare(String(b.id)));
  return function mockFrom(table) {
    if (table !== 'locations') {
      const emptyChain = {
        select() { return emptyChain; },
        eq() { return emptyChain; },
        in() { return emptyChain; },
        order() { return emptyChain; },
        range() { return Promise.resolve({ data: [], error: null }); },
        limit() { return Promise.resolve({ data: [], error: null }); },
        maybeSingle() { return Promise.resolve({ data: null, error: null }); },
        then(resolve, reject) {
          return Promise.resolve({ data: [], error: null }).then(resolve, reject);
        },
      };
      return emptyChain;
    }

    let orderKey = null;
    let eqId = null;
    let limitVal = null;

    const chain = {
      select() { return chain; },
      order(col) {
        orderKey = col;
        return chain;
      },
      eq(col, val) {
        if (col === 'id') eqId = val;
        return chain;
      },
      limit(n) {
        limitVal = n;
        return chain;
      },
      maybeSingle() {
        const hit = sorted.find((r) => r.id === eqId) || null;
        return Promise.resolve({ data: hit, error: null });
      },
      range(from, to) {
        assert.equal(orderKey, 'id', 'locations pagination must use stable order by id');
        if (failOnSecondPage && from > 0) {
          return Promise.resolve({ data: null, error: { message: 'simulated page 2 failure' } });
        }
        const cappedEnd = Math.min(to, from + maxServerBatch - 1);
        const slice = sorted.slice(from, cappedEnd + 1);
        return Promise.resolve({ data: slice, error: null });
      },
      then(resolve, reject) {
        const data = limitVal ? sorted.slice(0, limitVal) : sorted;
        return Promise.resolve({ data, error: null }).then(resolve, reject);
      },
    };
    return chain;
  };
}

test('locations-store paginates >2000 rows even with smaller server batches and rejects partial errors', async (t) => {
  const originalFrom = supabaseClient.from;
  t.after(() => {
    supabaseClient.from = originalFrom;
  });

  const rows = buildSampleLocations(2105, 5);
  supabaseClient.from = createSupabaseFromMock(rows, { maxServerBatch: 650 });

  const fullRes = await fetchLocationsFromSupabase();
  assert.equal(fullRes.ok, true);
  assert.equal(fullRes.locations.length, 2110);
  assert.ok(fullRes.locations.some((l) => l.id === 'loc-pag-2105'));

  const mapRes = await fetchMapLocationsFromSupabase();
  assert.equal(mapRes.ok, true);
  assert.equal(mapRes.locations.length, 2110);
  assert.ok(mapRes.locations.some((l) => l.id === 'loc-pag-2105'));

  const sitemapRes = await fetchLocationSitemapRows();
  assert.equal(sitemapRes.ok, true);
  assert.equal(sitemapRes.rows.length, 2110);
  assert.ok(sitemapRes.rows.some((r) => r.id === 'loc-pag-2105'));

  supabaseClient.from = createSupabaseFromMock(rows, { maxServerBatch: 650, failOnSecondPage: true });
  const failedMap = await fetchMapLocationsFromSupabase();
  assert.equal(failedMap.ok, false);
  assert.equal(failedMap.locations.length, 0);

  const failedFull = await fetchLocationsFromSupabase();
  assert.equal(failedFull.ok, false);
  assert.equal(failedFull.locations.length, 0);

  const failedSitemap = await fetchLocationSitemapRows();
  assert.equal(failedSitemap.ok, false);
  assert.equal(failedSitemap.rows.length, 0);
});

test('/api/data, /sitemap.xml and /p/:id include >2000 active cards and hide deleted ones', async (t) => {
  const originalFrom = supabaseClient.from;
  t.after(() => {
    supabaseClient.from = originalFrom;
  });

  const rows = buildSampleLocations(2105, 5);
  supabaseClient.from = createSupabaseFromMock(rows, { maxServerBatch: 700 });

  const server = app.listen(0);
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const { port } = server.address();

  const dataRes = await request(port, '/api/data');
  assert.equal(dataRes.status, 200);
  const payload = JSON.parse(dataRes.body);
  assert.equal(payload.mockLocations.length, 2105);
  assert.ok(payload.mockLocations.some((l) => l.id === 'loc-pag-2105'));
  assert.equal(payload.mockLocations.some((l) => l.id === 'loc-pag-del-01'), false);

  const sitemapRes = await request(port, '/sitemap.xml');
  assert.equal(sitemapRes.status, 200);
  assert.ok(sitemapRes.body.includes('/p/loc-pag-2105'));
  assert.equal(sitemapRes.body.includes('/p/loc-pag-del-01'), false);

  const lastCardRes = await request(port, '/p/loc-pag-2105');
  assert.equal(lastCardRes.status, 200);
  assert.ok(lastCardRes.body.includes('Майстер Пагінації 2105'));

  const deletedCardRes = await request(port, '/p/loc-pag-del-01');
  assert.equal(deletedCardRes.status, 404);
});

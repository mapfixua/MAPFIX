'use strict';

require('./env.js');

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const path = require('path');
const mapCells = require('../map-cells.js');
const app = require('../server.js');

function request(port, urlPath) {
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: '127.0.0.1', port, path: urlPath, method: 'GET' }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        resolve({
          status: res.statusCode,
          headers: res.headers,
          body: Buffer.concat(chunks),
        });
      });
    });
    req.on('error', reject);
    req.end();
  });
}

test('cells slice the catalog and omit card text', () => {
  const id = mapCells.cellId(50.49, 30.33);
  assert.equal(id, mapCells.cellId(50.491, 30.331));
  assert.equal(mapCells.cellId(50.49, 30.33), '2524_1011');
  const slim = mapCells.slimMapLocation({
    id: 'a',
    lat: 50.49,
    lng: 30.33,
    cat: 'home',
    title: 'Майстер',
    text: 'довгий текст картки',
    views: 10,
    claimMethod: 'phone',
    prices: {},
    subcats: ['plumber'],
  });
  assert.equal(slim.text, undefined);
  assert.equal(slim.views, undefined);
  assert.equal(slim.claimMethod, undefined);
  assert.equal(slim.prices, undefined);
  assert.equal(slim.subcats[0], 'plumber');
  const cells = mapCells.locationsInCells(
    [
      { id: 'a', lat: 50.49, lng: 30.33, cat: 'home', title: 'А', text: 'ні' },
      { id: 'b', lat: 50.45, lng: 30.52, cat: 'auto', title: 'Б', text: 'ні' },
    ],
    [id]
  );
  assert.equal(cells[id].length, 1);
  assert.equal(cells[id][0].id, 'a');
  assert.deepEqual(mapCells.parseCellIds('2524_1011,nope,2524_1011'), ['2524_1011']);
  assert.equal(mapCells.cellIdsForBounds(40, 20, 60, 40), null);
});

test('map catalog omits points, cells and index come from the same snapshot', async (t) => {
  const server = app.listen(0);
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const { port } = server.address();
  const full = await request(port, '/api/data');
  const slim = await request(port, '/api/data?points=0');
  assert.equal(full.status, 200);
  assert.equal(slim.status, 200);
  assert.ok(slim.body.length < full.body.length);
  assert.match(String(slim.headers['cache-control'] || ''), /s-maxage=720/);
  const fullJson = JSON.parse(full.body.toString('utf8'));
  const slimJson = JSON.parse(slim.body.toString('utf8'));
  assert.ok(fullJson.mockLocations.length > 0);
  assert.equal(slimJson.mockLocations.length, 0);
  assert.ok(slimJson.masterCatalog.home);
  const sample = fullJson.mockLocations.find((loc) => Number.isFinite(Number(loc.lat)));
  const cell = mapCells.cellId(sample.lat, sample.lng);
  const tile = await request(port, '/api/map/cells?ids=' + cell);
  assert.equal(tile.status, 200);
  assert.match(String(tile.headers['cache-control'] || ''), /s-maxage=720/);
  const tileJson = JSON.parse(tile.body.toString('utf8'));
  assert.ok(tileJson.cells[cell].some((loc) => loc.id === sample.id));
  assert.equal(tileJson.cells[cell].some((loc) => loc.text), false);
  const index = await request(port, '/api/map/index.json');
  const indexJson = JSON.parse(index.body.toString('utf8'));
  assert.equal(indexJson.locations.length, fullJson.mockLocations.length);
  assert.equal(indexJson.locations.some((loc) => loc.text), false);
  assert.ok(index.body.length < full.body.length);
});

test('the map asks for squares instead of every point', () => {
  const appJs = fs.readFileSync(path.join(__dirname, '../public/js/mapfix-app.js'), 'utf8');
  assert.match(appJs, /\/api\/data\?points=0/);
  assert.match(appJs, /\/api\/map\/cells\?ids=/);
  assert.match(appJs, /\/api\/map\/index\.json/);
  assert.equal(/fetch\(\s*['"]\/api\/data['"]/.test(appJs), false);
  assert.match(appJs, /MAP_CELL_LAT = 0\.02/);
  assert.match(appJs, /MAP_CELL_LNG = 0\.03/);
  const server = fs.readFileSync(path.join(__dirname, '../server.js'), 'utf8');
  assert.match(server, /locationsInCells\(publicLocations\(data\.mockLocations\)/);
  const cells = fs.readFileSync(path.join(__dirname, '../map-cells.js'), 'utf8');
  assert.equal(cells.includes('supabase'), false);
  assert.equal(cells.includes('.select('), false);
});

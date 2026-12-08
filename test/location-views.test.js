'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');

test('map columns omit fields that toDbRow would blank on upsert', () => {
  const store = fs.readFileSync(path.join(root, 'locations-store.js'), 'utf8');
  assert.match(store, /MAP_LOCATION_COLUMNS/);
  assert.equal(store.includes("'photos'"), false);
  assert.equal(store.includes("'reviews'"), false);
  assert.equal(store.includes("'schedule'"), false);
  assert.match(store, /async function incrementLocationViews/);
});

test('view route updates views only — never upsertLocationsToSupabase from a slim card', () => {
  const server = fs.readFileSync(path.join(root, 'server.js'), 'utf8');
  const view = server.slice(
    server.indexOf("app.post('/api/locations/:id/view'"),
    server.indexOf("app.post('/api/locations/:id/click'")
  );
  assert.match(view, /incrementLocationViews/);
  assert.equal(view.includes('upsertLocationsToSupabase'), false);
  assert.match(view, /Never upsert that projection/);
});

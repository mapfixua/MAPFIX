'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const density = require('../public/js/map-density.js');

test('without a category the map stays on clusters until a close zoom and a small count', () => {
  const city = density.plan({ zoom: 11, hasCategory: false, inViewCount: 400 });
  assert.equal(city.pins, false);
  assert.equal(city.disableClusteringAtZoom, 22);

  const mid = density.plan({ zoom: 14, hasCategory: false, inViewCount: 40 });
  assert.equal(mid.pins, false);

  const close = density.plan({ zoom: 16, hasCategory: false, inViewCount: 40 });
  assert.equal(close.pins, true);
  assert.equal(close.disableClusteringAtZoom, 16);

  const crowded = density.plan({ zoom: 17, hasCategory: false, inViewCount: 200 });
  assert.equal(crowded.pins, false);
});

test('a chosen category reveals pins from zoom 15, still capped', () => {
  const far = density.plan({ zoom: 12, hasCategory: true, inViewCount: 30 });
  assert.equal(far.pins, false);
  const near = density.plan({ zoom: 15, hasCategory: true, inViewCount: 80 });
  assert.equal(near.pins, true);
  assert.equal(near.cap, 120);
  const tooMany = density.plan({ zoom: 15, hasCategory: true, inViewCount: 180 });
  assert.equal(tooMany.pins, false);
});

test('density module does not fetch or touch cell loading', () => {
  const src = fs.readFileSync(path.join(__dirname, '../public/js/map-density.js'), 'utf8');
  assert.equal(/fetch\s*\(|supabase|loadMapTiles|select\s+\*/i.test(src), false);
});

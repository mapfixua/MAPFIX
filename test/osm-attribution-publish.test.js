'use strict';

require('./env.js');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  buildLocationFromCandidate,
  selectPublishable,
  publishBlockReason,
  osmUrlForCandidate,
  locationIdForPlace,
} = require('../places-publish.js');

const catalog = { repair: { name: 'Ремонт', subcats: { phones: { name: 'Ремонт телефонів', items: [] } } } };

function osmRow(extra = {}) {
  return {
    id: 'c-osm-1',
    place_id: 'osm:node/4965020923',
    status: 'approved',
    dedup_status: 'new',
    proposed_cat: 'repair',
    proposed_subcats: ['phones'],
    proposed_services: [],
    proposed_title: 'Сервіс Тест',
    proposed_phone: '+380443577582',
    proposed_address: 'Київ',
    proposed_lat: 50.4682645,
    proposed_lng: 30.3604953,
    raw_payload: { source: 'openstreetmap', osm: { type: 'node', id: 4965020923 } },
    ...extra,
  };
}

test('OSM candidate becomes an osm location: no Google text, no google_place_id, credit with link', () => {
  const loc = buildLocationFromCandidate(osmRow(), catalog);
  assert.equal(loc.importSource, 'osm');
  assert.equal(loc.googlePlaceId, null);
  assert.equal(loc.businessStatus, null);
  assert.doesNotMatch(loc.text, /Google/i);
  assert.match(loc.text, /^Імпортовано з OpenStreetMap\./);
  assert.match(loc.text, /© OpenStreetMap contributors: https:\/\/www\.openstreetmap\.org\/node\/4965020923$/);
  assert.equal(loc.id, locationIdForPlace('osm:node/4965020923'));
  assert.equal(loc.providerId, null);
});

test('OSM url comes from place_id when raw_payload has no osm block and rejects garbage', () => {
  assert.equal(osmUrlForCandidate({ place_id: 'osm:way/77', raw_payload: {} }), 'https://www.openstreetmap.org/way/77');
  assert.equal(osmUrlForCandidate({ place_id: 'osm:node/1', raw_payload: { osm: { type: 'node"><x', id: '1' } } }), '');
  assert.equal(osmUrlForCandidate({ place_id: 'places/abc', raw_payload: {} }), '');
  const loc = buildLocationFromCandidate(osmRow({ place_id: 'osm:weird', raw_payload: {} }), catalog);
  assert.equal(loc.text, 'Імпортовано з OpenStreetMap. © OpenStreetMap contributors');
});

test('Google candidates keep the old shape', () => {
  const loc = buildLocationFromCandidate(
    osmRow({ place_id: 'ChIJabc', raw_payload: { details: { rating: 4.5, userRatingCount: 3, reviews: [] } }, business_status: 'OPERATIONAL' }),
    catalog
  );
  assert.equal(loc.importSource, 'places_v2');
  assert.equal(loc.googlePlaceId, 'ChIJabc');
  assert.equal(loc.text, '');
  assert.doesNotMatch(loc.text, /Google Maps|Імпортовано|OpenStreetMap|locator|Opendatabot/i);
  assert.equal(loc.businessStatus, 'OPERATIONAL');
});

test('catalog and pilot candidates publish without an import-source signature', () => {
  const prefixes = ['locator:ua/123', 'locator_w2:ua/456', 'odb:789', 'pilot:kyiv/1'];
  for (const placeId of prefixes) {
    const loc = buildLocationFromCandidate(
      osmRow({
        place_id: placeId,
        raw_payload: { source: placeId.split(':')[0] },
        verification: { description: 'Внутрішня нотатка імпорту' },
      }),
      catalog
    );
    assert.equal(loc.text, '', placeId);
    assert.doesNotMatch(String(loc.text), /Імпортовано з Google Maps|Google Maps|locator\.ua|Opendatabot|OpenStreetMap|Імпортовано/i);
  }
});

test('a candidate with its own description keeps that text and still drops source stubs', () => {
  const kept = buildLocationFromCandidate(
    osmRow({ place_id: 'locator:ua/9', proposed_text: 'Ремонт телефонів на Подолі.' }),
    catalog
  );
  assert.equal(kept.text, 'Ремонт телефонів на Подолі.');
  const stub = buildLocationFromCandidate(
    osmRow({ place_id: 'odb:9', description: 'Імпортовано з Google Maps (Київ / Коцюбинське).' }),
    catalog
  );
  assert.equal(stub.text, '');
});

test('approved OSM candidate is publishable without a Google id and is not published twice', () => {
  const first = selectPublishable([osmRow()], [], catalog);
  assert.equal(first.created.length, 1);
  assert.equal(first.skipped.length, 0);
  const location = first.created[0].location;
  const again = selectPublishable([osmRow()], [location], catalog);
  assert.equal(again.created.length, 0);
  assert.match(again.skipped[0].reason, /^(id_exists|duplicate_of )/);
});

test('pending / needs-review OSM rows are never publishable until approved', () => {
  assert.equal(publishBlockReason(osmRow({ status: 'pending' })), 'not_approved');
  const res = selectPublishable([osmRow({ status: 'pending' })], [], catalog);
  assert.equal(res.created.length, 0);
});

test('map tiles carry the OpenStreetMap credit; card links OSM source; terms mention ODbL', () => {
  const app = fs.readFileSync(path.join(__dirname, '../public/js/mapfix-app.js'), 'utf8');
  assert.match(app, /tile\.openstreetmap\.org\/\{z\}\/\{x\}\/\{y\}\.png', \{\s*attribution: '&copy; <a href="https:\/\/www\.openstreetmap\.org\/copyright"[^']*>OpenStreetMap<\/a> contributors'/);
  assert.match(app, /function aboutTextHtml/);
  assert.match(app, /\$\{aboutTextHtml\(aboutText\)\}/);
  const terms = fs.readFileSync(path.join(__dirname, '../public/terms.html'), 'utf8');
  assert.match(terms, /OpenStreetMap contributors/);
  assert.match(terms, /ODbL/);
});

test('aboutTextHtml only links well-formed osm.org objects and escapes the rest', () => {
  const app = fs.readFileSync(path.join(__dirname, '../public/js/mapfix-app.js'), 'utf8');
  const start = app.indexOf('function aboutTextHtml');
  const end = app.indexOf('function escapeHtml', start);
  const escapeHtml = (v) => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  // eslint-disable-next-line no-new-func
  const fn = new Function('escapeHtml', `${app.slice(start, end)}; return aboutTextHtml;`)(escapeHtml);
  const html = fn('Імпортовано з OpenStreetMap. © OpenStreetMap contributors: https://www.openstreetmap.org/node/123');
  assert.equal(
    html,
    'Імпортовано з OpenStreetMap. © OpenStreetMap contributors <a href="https://www.openstreetmap.org/node/123" target="_blank" rel="noopener noreferrer">OpenStreetMap</a>'
  );
  assert.equal(fn('<b>x</b> https://evil.example/node/1'), '&lt;b&gt;x&lt;/b&gt; https://evil.example/node/1');
  assert.equal(fn('Про майстра'), 'Про майстра');
});

test('OSM credit text is a template for SEO (generated sentence) but the visible card keeps the credit link', () => {
  const { isImportTemplateText, publicCardText, publicCardTextWithCredit } = require('../seo.js');
  const text = 'Імпортовано з OpenStreetMap. © OpenStreetMap contributors: https://www.openstreetmap.org/node/4965020923';
  const loc = { id: 'loc-imp-x', cat: 'repair', subcats: ['phones'], title: 'Сервіс Тест', text, address: 'Київ', lat: 50.47, lng: 30.36 };
  const catalog = { repair: { name: 'Ремонт', subcats: { phones: { name: 'Ремонт телефонів', items: [] } } } };
  assert.equal(isImportTemplateText(text), true);
  assert.equal(isImportTemplateText('Імпортовано з OpenStreetMap. © OpenStreetMap contributors'), true);
  assert.equal(isImportTemplateText('Імпортовано з OpenStreetMap. Майстер Іван: ремонт швидко'), false);
  assert.doesNotMatch(publicCardText(loc, catalog), /OpenStreetMap|Імпортовано/);
  const visible = publicCardTextWithCredit(loc, catalog);
  assert.match(visible, / © OpenStreetMap contributors: https:\/\/www\.openstreetmap\.org\/node\/4965020923$/);
  assert.equal(publicCardTextWithCredit({ ...loc, text: 'Власний опис майстра' }, catalog), 'Власний опис майстра');
});

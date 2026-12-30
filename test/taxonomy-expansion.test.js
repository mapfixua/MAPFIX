'use strict';

require('./env.js');

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const http = require('http');

const taxonomy = require('../service-taxonomy.js');
const seo = require('../seo.js');
const { loadMasterCatalog } = require('../catalog-data.js');
const { parseVoiceSearch, clearSearchCache } = require('../search-ai.js');
const { buildClassifyResponseSchema } = require('../catalog-taxonomy.js');
const { suggestFromKeywords } = require('../places-classify.js');

const catalog = loadMasterCatalog();

test('taxonomy keeps existing keys and adds the 14 groups beside them', () => {
  const before = JSON.stringify(catalog);
  const merged = taxonomy.mergeCatalog(catalog);
  assert.equal(JSON.stringify(catalog), before);
  assert.equal(merged.home.subcats.plumber.name, catalog.home.subcats.plumber.name);
  assert.equal(merged.medical.subcats.dentistry.name, catalog.medical.subcats.dentistry.name);
  assert.equal(merged.auto.subcats.tyres.name, catalog.auto.subcats.tyres.name);
  assert.ok(catalog.legal);
  assert.ok(catalog.events);
  assert.ok(catalog.it);
  assert.ok(merged.home.subcats.generators);
  assert.ok(merged.repair.subcats.cartridge);
  assert.ok(merged.legal.subcats.notary);
  assert.ok(merged.legal.subcats.advocate);
  assert.equal(taxonomy.GROUPS.length, 14);
  assert.equal(taxonomy.FIRST_CHIPS.length, 7);
  assert.equal(Object.keys(taxonomy.PIN_COLORS).length, 6);
  assert.equal(taxonomy.collectSynonyms().conflicts.length, 0);
});

test('spoken queries resolve to a category without calling Gemini', async () => {
  clearSearchCache();
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    throw new Error('gemini should stay idle');
  };
  const cases = [
    ['зубний', 'medical', 'dentistry'],
    ['У меня спустило колесо на авто', 'auto', 'tyres'],
    ['адвокат', 'legal', 'advocate'],
    ['картридж', 'repair', 'cartridge'],
    ['нотаріус', 'legal', 'notary'],
    ['заправка катриджа', 'repair', 'cartridge'],
  ];
  for (const [query, category, subcategory] of cases) {
    const result = await parseVoiceSearch(query, catalog, { geminiApiKey: 'test-key', fetchImpl });
    assert.equal(result.category, category, query);
    assert.equal(result.subcategory, subcategory, query);
    assert.equal(result.source, 'local', query);
  }
  assert.equal(calls, 0);
});

test('existing oil and tyre routing stays on the old keys', async () => {
  clearSearchCache();
  const oil = await parseVoiceSearch('заміна масла', catalog, {});
  assert.equal(oil.category, 'auto');
  assert.equal(oil.subcategory, 'maintenance');
  const district = await parseVoiceSearch('Святошин', catalog, {});
  assert.equal(district.area, 'sviatoshyn');
  assert.equal(district.category, null);
});

test('new category pages stay noindex and out of the sitemap until they have cards', () => {
  const merged = taxonomy.mergeCatalog(catalog);
  const dental = {
    id: 'dent-1',
    title: 'Клініка на карті',
    cat: 'medical',
    subcats: ['dentistry'],
    lat: 50.45,
    lng: 30.52,
    address: 'Київ',
  };
  const legalPage = seo.resolveSeoRequest({
    pathname: '/kyiv/legal/notary',
    query: {},
    catalog: merged,
    locations: [dental],
  });
  assert.equal(legalPage.notFound, undefined);
  assert.equal(legalPage.noindex, true);
  const medicalPage = seo.resolveSeoRequest({
    pathname: '/kyiv/medical/dentistry',
    query: {},
    catalog: merged,
    locations: [dental],
  });
  assert.equal(medicalPage.noindex, false);
  const categories = Object.keys(merged).map((key) => ({ key }));
  const subcats = Object.entries(merged).flatMap(([cat, row]) =>
    Object.keys(row.subcats || {}).map((sub) => ({ cat, sub }))
  );
  const sm = seo.sitemapXml({ categories, subcats, locations: [dental] });
  assert.equal(sm.includes('/kyiv/legal'), false);
  assert.equal(sm.includes('/legal/notary'), false);
  assert.ok(sm.includes('/kyiv/medical'));
  const html = seo.crawlerHtml(
    seo.buildSeo({ loc: '', cat: 'legal', area: '', sub: 'notary', page: 1 }, { masterCatalog: merged, mockLocations: [] }),
    { loc: '', cat: 'legal', area: '', sub: 'notary', page: 1 },
    { masterCatalog: merged, mockLocations: [] }
  );
  assert.match(html, /не надає юридичних консультацій/);
  const medicalHtml = seo.visibleSeoHtml(
    seo.buildSeo({ loc: '', cat: 'medical', area: '', sub: '', page: 1 }, { masterCatalog: merged, mockLocations: [dental] }),
    { loc: '', cat: 'medical', area: '', sub: '', page: 1 },
    { masterCatalog: merged, mockLocations: [dental] }
  );
  assert.match(medicalHtml, /не надає медичних консультацій/);
});

test('other service does not create a category, new keys pass validation', () => {
  const other = taxonomy.resolveProviderCategory({ otherService: 'Ремонт квадрокоптера' }, catalog);
  assert.equal(other.ok, true);
  assert.deepEqual(other.serviceCategories, []);
  assert.equal(other.needsModeration, true);
  assert.ok(catalog.legal);
  const known = taxonomy.resolveProviderCategory(
    { categoryKey: 'legal', subcategoryKey: 'notary' },
    catalog
  );
  assert.equal(known.ok, true);
  assert.deepEqual(known.serviceCategories, ['legal']);
  assert.equal(known.serviceSubcategories[0].subcategory, 'notary');
  const garbage = taxonomy.resolveProviderCategory({ categoryKey: 'custom_нова' }, catalog);
  assert.equal(garbage.ok, false);
});

test('import classifier schema includes the new keys', () => {
  const schema = buildClassifyResponseSchema(taxonomy.mergeCatalog(catalog));
  assert.ok(schema.properties.category.enum.includes('legal'));
  assert.ok(schema.properties.category.enum.includes('it'));
  assert.ok(schema.properties.subcategory.enum.includes('notary'));
  assert.ok(schema.properties.subcategory.enum.includes('generators'));
  assert.ok(schema.properties.subcategory.enum.includes('cartridge'));
  assert.ok(schema.properties.category.enum.includes('home'));
  const hinted = suggestFromKeywords(
    { title: 'Нотаріус Шевченка', types: ['notary'] },
    catalog
  );
  assert.equal(hinted.category, 'legal');
  assert.equal(hinted.subcategory, 'notary');
});

test('registration page reads the static taxonomy, not /api/data', () => {
  const html = fs.readFileSync(path.join(__dirname, '../public/register.html'), 'utf8');
  assert.equal(html.includes('/api/data'), false);
  assert.ok(html.includes('/taxonomy.json'));
  assert.ok(html.includes('Інша послуга'));
});

test('GET /taxonomy.json is static and does not embed locations', async (t) => {
  const app = require('../server.js');
  const server = app.listen(0);
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const { port } = server.address();
  const res = await new Promise((resolve, reject) => {
    http.get({ hostname: '127.0.0.1', port, path: '/taxonomy.json' }, (response) => {
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks) }));
    }).on('error', reject);
  });
  assert.equal(res.status, 200);
  assert.match(String(res.headers['cache-control'] || ''), /s-maxage=/);
  const payload = JSON.parse(res.body.toString('utf8'));
  assert.equal(payload.mockLocations, undefined);
  assert.equal(payload.groups.length, 14);
  assert.ok(payload.disclaimers.medical);
  assert.ok(payload.disclaimers.legal);
});

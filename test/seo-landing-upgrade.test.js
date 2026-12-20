'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const seo = require('../seo.js');
const taxonomy = require('../service-taxonomy.js');

const raw = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data.json'), 'utf8'));
const catalog = taxonomy.mergeCatalog(raw.masterCatalog || {});
const locations = (raw.mockLocations || []).filter((loc) => loc && loc.id && !loc.trashed && !loc.deletedAt);

function landings() {
  const rows = [{ loc: '', cat: '', area: '', sub: '', page: 1 }];
  for (const area of seo.SITEMAP_AREAS) rows.push({ loc: '', cat: '', area, sub: '', page: 1 });
  for (const [cat, row] of Object.entries(catalog)) {
    rows.push({ loc: '', cat, area: '', sub: '', page: 1 });
    for (const sub of Object.keys(row.subcats || {})) {
      if (seo.canonicalPath({ cat, sub }) !== `/kyiv/${cat}/${sub}`) continue;
      const canon = sub;
      rows.push({ loc: '', cat, area: '', sub: canon, page: 1 });
      for (const area of seo.SITEMAP_AREAS) {
        rows.push({ loc: '', cat, area, sub: canon, page: 1 });
      }
    }
    for (const area of seo.SITEMAP_AREAS) rows.push({ loc: '', cat, area, sub: '', page: 1 });
  }
  return rows;
}

test('every category and subcategory landing has a unique title and H1', () => {
  const titles = new Map();
  const h1s = new Map();
  const descriptions = new Map();
  for (const landing of landings()) {
    const built = seo.buildSeo(landing, { masterCatalog: catalog, mockLocations: locations });
    const key = seo.canonicalPath(landing);
    assert.ok(built.title, key);
    assert.ok(built.h1, key);
    assert.ok(built.description, key);
    if (titles.has(built.title)) {
      assert.fail(`duplicate title ${built.title} on ${key} and ${titles.get(built.title)}`);
    }
    if (h1s.has(built.h1)) {
      assert.fail(`duplicate h1 ${built.h1} on ${key} and ${h1s.get(built.h1)}`);
    }
    titles.set(built.title, key);
    h1s.set(built.h1, key);
    descriptions.set(built.description, key);
  }
  assert.ok(titles.size > 100);
  const notary = seo.buildSeo(
    { cat: 'legal', sub: 'notary', area: 'akademmistechko', page: 1 },
    { masterCatalog: catalog, mockLocations: locations }
  );
  const lawyer = seo.buildSeo(
    { cat: 'legal', sub: 'lawyer', area: 'akademmistechko', page: 1 },
    { masterCatalog: catalog, mockLocations: locations }
  );
  assert.match(notary.h1, /Нотаріус/);
  assert.match(lawyer.h1, /Юрист і адвокат/);
  assert.notEqual(notary.title, lawyer.title);
  assert.notEqual(notary.h1, lawyer.h1);
});

test('Виноградар is a live district landing and enters the sitemap', () => {
  assert.equal(seo.SEO_AREAS.vynohradar.name, 'Виноградар');
  assert.equal(seo.SEO_AREAS.vynohradar.on, 'Виноградарі');
  assert.equal(seo.AREA_RADIUS_KM.vynohradar, 2);
  const decision = seo.resolveSeoRequest({
    pathname: '/kyiv/vynohradar',
    query: {},
    catalog,
    locations,
  });
  assert.equal(decision.notFound, undefined);
  assert.equal(decision.landing.area, 'vynohradar');
  const xml = seo.sitemapXml({
    categories: Object.keys(catalog).map((key) => ({ key })),
    subcats: Object.entries(catalog).flatMap(([cat, row]) =>
      Object.keys(row.subcats || {}).map((sub) => ({ cat, sub }))
    ),
    locations: locations.concat([
      {
        id: 'loc-vyno-1',
        title: 'Майстер на Виноградарі',
        cat: 'home',
        subcats: ['plumber'],
        lat: 50.509,
        lng: 30.424,
        address: 'Виноградар, Київ',
      },
      {
        id: 'loc-vyno-2',
        title: 'Другий майстер на Виноградарі',
        cat: 'home',
        subcats: ['plumber'],
        lat: 50.51,
        lng: 30.425,
        address: 'Виноградар, Київ',
      },
    ]),
  });
  assert.match(xml, /\/kyiv\/vynohradar</);
  assert.equal(xml.includes('?page='), false);
  assert.equal(xml.includes('ремонт_електроприладів'), false);
  assert.equal(xml.includes('%D1%80%D0%B5%D0%BC%D0%BE%D0%BD%D1%82'), false);
});

test('legacy Cyrillic appliance slug 301s to the ASCII appliances page', () => {
  const encoded = seo.resolveSeoRequest({
    pathname: '/kyiv/repair/%D1%80%D0%B5%D0%BC%D0%BE%D0%BD%D1%82_%D0%B5%D0%BB%D0%B5%D0%BA%D1%82%D1%80%D0%BE%D0%BF%D1%80%D0%B8%D0%BB%D0%B0%D0%B4%D1%96%D0%B2',
    query: {},
    catalog,
    locations,
  });
  assert.equal(encoded.redirect, '/kyiv/repair/appliances');
  const district = seo.resolveSeoRequest({
    pathname: '/kyiv/sviatoshyn/repair/ремонт_електроприладів',
    query: {},
    catalog,
    locations,
  });
  assert.equal(district.redirect, '/kyiv/sviatoshyn/repair/appliances');
});

test('SSR listing cards expose tel links, ratings and a short snippet', () => {
  const loc = {
    id: 'loc-phone-card',
    title: 'Нотаріус Тест',
    cat: 'legal',
    subcats: ['notary'],
    address: 'вулиця Тестова, 1, Київ',
    phone: '+380441112233',
    rating: 4.6,
    reviewsCount: 12,
    text: 'Засвідчую довіреності та договори поруч із метро.',
    lat: 50.4655,
    lng: 30.355,
  };
  const data = { masterCatalog: catalog, mockLocations: [loc, { ...loc, id: 'loc-phone-card-2', title: 'Нотаріус Другий' }] };
  const landing = { cat: 'legal', sub: 'notary', area: '', page: 1 };
  const html = seo.crawlerHtml(seo.buildSeo(landing, data), landing, data);
  assert.match(html, /href="tel:\+380441112233"/);
  assert.match(html, /рейтинг 4\.6, 12 відгуків/);
  assert.match(html, /Засвідчую довіреності/);
  assert.match(html, /Питання|Схожі послуги|Ця послуга в інших районах|Популярні запити/);
});

test('missing live subcategories resolve to their own pages', () => {
  for (const [pathname, cat, sub] of [
    ['/kyiv/legal/accountant', 'legal', 'accountant'],
    ['/kyiv/food/cakes', 'food', 'cakes'],
    ['/kyiv/events/photo_video', 'events', 'photo_video'],
    ['/kyiv/education/creative', 'education', 'creative'],
  ]) {
    const decision = seo.resolveSeoRequest({ pathname, query: {}, catalog, locations });
    assert.equal(decision.notFound, undefined, pathname);
    assert.equal(decision.landing.cat, cat, pathname);
    assert.equal(decision.landing.sub, sub, pathname);
  }
  const alias = seo.resolveSeoRequest({
    pathname: '/kyiv/legal/accounting',
    query: {},
    catalog,
    locations,
  });
  assert.equal(alias.redirect, '/kyiv/legal/accountant');
});

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const seo = require('../seo.js');

const catalog = {
  beauty: {
    name: 'Краса',
    subcats: {
      nails: { name: 'Нігтьовий сервіс' },
      hair: { name: 'Перукарня' },
      massage: {
        name: 'Масаж',
        items: [
          { name: 'Класичний масаж спини (30 хв)' },
          { name: 'Еротичний масаж', discreet: true, tags: ['еротичний масаж', 'nuru'] },
        ],
      },
    },
  },
  repair: {
    name: 'Ремонт техніки',
    subcats: { phones: { name: 'Телефони' } },
  },
};

const salon = {
  id: 'loc-imp-5c17c2ba',
  title: 'Erotic massage Kiev salon, nuru , body',
  text: 'Знайдено на Google Maps',
  cat: 'beauty',
  subcats: ['massage'],
  address: 'вулиця Прорізна, 11, Київ, 01135',
  phone: '+380638555050',
  schedule: {},
  workingHours: '',
  prices: {},
  reviews: [],
  rating: 4.7,
  reviewsCount: 29,
  lat: 50.4479393,
  lng: 30.5179534,
};

const plumber = {
  id: 'loc-plumber',
  title: 'Сантехнік Коцюбинське',
  cat: 'home',
  subcats: ['plumber'],
  address: 'вул. Доківська, 7, Коцюбинське',
  phone: '+380671112233',
  lat: 50.4906,
  lng: 30.3347,
};

function dataWith(locations) {
  return { masterCatalog: catalog, mockLocations: locations };
}

test('awkward English titles become a Ukrainian snippet without invented facts', () => {
  const built = seo.buildSeo({ loc: salon.id }, dataWith([salon]));
  assert.equal(built.h1, 'Erotic massage Kiev salon, nuru, body');
  assert.equal(built.title, 'Еротичний масаж на вул. Прорізна, 11 — телефон | Mapfix');
  assert.equal(built.title.includes('  ,'), false);
  assert.match(built.title, /телефон/);
  assert.doesNotMatch(built.title, /відгук/i);
  assert.doesNotMatch(built.title, /годин/i);
  assert.doesNotMatch(built.title, /4\.7/);
  assert.match(built.description, /Еротичний масаж на вул\. Прорізна, 11, Київ/);
  assert.match(built.description, /Телефон є на картці/);
  assert.doesNotMatch(built.description, /Працює/);
  assert.doesNotMatch(built.description, /4\.7|29/);
  assert.equal(/\s,/.test(built.title), false);
  assert.equal(/\s,/.test(built.description), false);
});

test('hours and Mapfix reviews appear in the snippet only when the card has them', () => {
  const withFacts = {
    ...salon,
    id: 'loc-with-facts',
    schedule: { Пн: '10:00-22:00', Вт: '10:00-22:00' },
    reviews: [{ source: 'mapfix', userId: 'u1', createdAt: '2026-12-01', rating: 5, text: 'Дуже уважно працюють.' }],
  };
  const built = seo.buildSeo({ loc: withFacts.id }, dataWith([withFacts]));
  assert.equal(built.title, 'Еротичний масаж на вул. Прорізна, 11 — відгуки, телефон, години | Mapfix');
  assert.match(built.description, /Працює/);
});

test('a Ukrainian card title is not rewritten', () => {
  const loc = { ...plumber, cat: 'home' };
  const catalogHome = {
    home: { name: 'Дім', subcats: { plumber: { name: 'Послуги сантехніка' } } },
  };
  const built = seo.buildSeo({ loc: loc.id }, { masterCatalog: catalogHome, mockLocations: [loc] });
  assert.match(built.title, /Сантехнік Коцюбинське/);
  assert.doesNotMatch(built.title, /^Послуги сантехніка на/);
});

test('JSON-LD LocalBusiness keeps real contacts and skips imported Google ratings', () => {
  const landing = { loc: salon.id };
  const graph = seo.jsonLdGraph(seo.buildSeo(landing, dataWith([salon])), landing, dataWith([salon]));
  const biz = graph['@graph'].find((node) => String(node['@id'] || '').endsWith('#biz'));
  assert.equal(biz.name, 'Erotic massage Kiev salon, nuru, body');
  assert.equal(biz.telephone, '+380638555050');
  assert.equal(biz.address.streetAddress, 'вулиця Прорізна, 11, Київ, 01135');
  assert.equal(biz.address.addressLocality, 'Київ');
  assert.equal(biz.geo.latitude, 50.4479393);
  assert.equal(Boolean(biz.openingHoursSpecification), false);
  assert.equal(Boolean(biz.aggregateRating), false);
  assert.doesNotMatch(JSON.stringify(biz), /4\.7/);
});

test('JSON-LD adds hours and aggregateRating from Mapfix data only', () => {
  const loc = {
    ...salon,
    id: 'loc-ld',
    schedule: { Пн: '10:00 - 22:00' },
    reviews: [{ source: 'mapfix', userId: 'u1', createdAt: '2026-12-01', rating: 5, text: 'Дуже уважно працюють.' }],
  };
  const landing = { loc: loc.id };
  const graph = seo.jsonLdGraph(seo.buildSeo(landing, dataWith([loc])), landing, dataWith([loc]));
  const biz = graph['@graph'].find((node) => String(node['@id'] || '').endsWith('#biz'));
  assert.ok(Array.isArray(biz.openingHoursSpecification) && biz.openingHoursSpecification.length);
  assert.equal(biz.aggregateRating.reviewCount, 1);
  assert.equal(biz.aggregateRating.ratingValue, 5);
});

test('card page has nearby category links and a claim CTA with utm_source=card_cta', () => {
  const html = seo.crawlerHtml(seo.buildSeo({ loc: salon.id }, dataWith([salon])), { loc: salon.id }, dataWith([salon]));
  assert.match(html, /Шукаєте майстра поруч\?/);
  assert.match(html, /\/kyiv\/beauty\/hair/);
  assert.match(html, /Перукар/);
  assert.match(html, /\/kyiv\/beauty\/nails/);
  assert.match(html, /Манікюр/);
  assert.match(html, /\/kyiv\/repair/);
  assert.match(html, /Ремонт/);
  assert.match(html, /Забрати картку/);
  assert.doesNotMatch(html, /Забрати картку бізнесу/);
  assert.match(html, /Безкоштовно\. Підтвердження дзвінком або кодом у Telegram/);
  assert.match(html, /<a [^>]*href="[^"]*claim-telegram"/);
  assert.match(html, /utm_source=card_cta/);
  assert.match(html, /register\.html/);
});

test('discreet service stays off the home page and general collections', () => {
  const locs = [salon, { ...plumber, cat: 'beauty', subcats: ['nails'], title: 'Манікюр на Подолі', address: 'вул. Сагайдачного, 1, Київ' }];
  const data = dataWith(locs);
  const home = seo.buildListing({ loc: '', cat: '', area: '', sub: '', page: 1 }, locs);
  assert.equal(home.filtered.some((row) => row.id === salon.id), false);
  const beauty = seo.buildListing({ loc: '', cat: 'beauty', area: '', sub: '', page: 1 }, locs);
  assert.equal(beauty.filtered.some((row) => row.id === salon.id), false);
  const massage = seo.buildListing({ loc: '', cat: 'beauty', area: '', sub: 'massage', page: 1 }, locs);
  assert.equal(massage.filtered.some((row) => row.id === salon.id), false);
  const sm = seo.sitemapXml({
    categories: [{ key: 'beauty' }, { key: 'repair' }],
    subcats: [
      { cat: 'beauty', sub: 'nails' },
      { cat: 'beauty', sub: 'massage' },
    ],
    locations: locs,
  });
  assert.doesNotMatch(sm, /erotic_massage/);
  assert.match(sm, /\/p\/loc-imp-5c17c2ba</);
  const homeHtml = seo.visibleSeoHtml(seo.buildSeo({ loc: '', cat: '', area: '', sub: '', page: 1 }, data), { loc: '', cat: '', area: '', sub: '', page: 1 }, data);
  assert.doesNotMatch(homeHtml, /erotic_massage|Еротичний масаж/);
  const beautyHtml = seo.visibleSeoHtml(
    seo.buildSeo({ loc: '', cat: 'beauty', area: '', sub: '', page: 1 }, data),
    { loc: '', cat: 'beauty', area: '', sub: '', page: 1 },
    data
  );
  assert.doesNotMatch(beautyHtml, /erotic_massage|Еротичний масаж/);
  const massageHtml = seo.visibleSeoHtml(
    seo.buildSeo({ loc: '', cat: 'beauty', area: '', sub: 'massage', page: 1 }, data),
    { loc: '', cat: 'beauty', area: '', sub: 'massage', page: 1 },
    data
  );
  assert.doesNotMatch(massageHtml, /erotic_massage|Еротичний масаж|loc-imp-5c17c2ba/);
});

test('retired erotic-massage landings 301 to the card', () => {
  for (const pathname of [
    '/kyiv/beauty/erotic_massage',
    '/kyiv/erotychnyi-masazh',
    '/kyiv/erotic-massage',
    '/kyiv/kotsiubynske/beauty/erotic_massage',
  ]) {
    const decision = seo.resolveSeoRequest({ pathname, catalog, locations: [salon] });
    assert.equal(decision.redirect, '/p/loc-imp-5c17c2ba');
  }
  const card = seo.resolveSeoRequest({ pathname: '/p/loc-imp-5c17c2ba', catalog, locations: [salon] });
  assert.equal(card.landing && card.landing.loc, salon.id);
});

test('the map app keeps the nearby block and hides the discreet sub from ordinary browse', () => {
  const app = fs.readFileSync(path.join(__dirname, '../public/js/mapfix-app.js'), 'utf8');
  assert.match(app, /Шукаєте майстра поруч\?/);
  assert.match(app, /params\.set\('utm_source', 'card_cta'\)/);
  assert.match(app, /Забрати картку/);
  assert.match(app, /Забрати через Telegram/);
  assert.match(app, /claimResultIsVisible/);
  assert.match(app, /claimResultToast/);
  assert.doesNotMatch(app, /card-claim-tg-form/);
  assert.doesNotMatch(app, /Забрати картку бізнесу/);
  assert.match(app, /data-claim-cta/);
  assert.match(app, /claim-self/);
  assert.match(app, /Заявку надіслано, ми зателефонуємо на номер з картки/);
  assert.doesNotMatch(app, /Це ваш салон\? Заберіть картку безкоштовно/);
  assert.match(app, /catalogSubIsDiscreet/);
  assert.match(app, /catalogItemIsDiscreet/);
  assert.doesNotMatch(app, /beauty\/erotic_massage/);
  const css = fs.readFileSync(path.join(__dirname, '../public/css/mapfix-map.css'), 'utf8');
  assert.match(app, /cardClaimDockHtml/);
  assert.match(app, /detailClaimDock/);
  assert.match(app, /Це ваш бізнес\?/);
  assert.match(css, /#sidebar-detail-view\.mode-dive \.profile-more-body/);
  assert.match(css, /touch-action:\s*pan-y/);
  assert.match(css, /#app-shell\.poster-anchored #sidebar-detail-view\.show\.mode-dive #detailClaimDock:not\(\[hidden\]\)/);
  assert.match(css, /#detailClaimDock,[\s\S]*display:\s*none/);
});

test('schemaBusinessType maps legal, massage and multi-subcategory cards accurately', () => {
  assert.equal(seo.schemaBusinessType({ cat: 'legal', subcats: ['notary'] }), 'Notary');
  assert.equal(seo.schemaBusinessType({ cat: 'legal', subcats: ['lawyer'] }), 'Attorney');
  assert.equal(seo.schemaBusinessType({ cat: 'legal', subcats: ['accountant'] }), 'AccountingService');
  assert.equal(seo.schemaBusinessType({ cat: 'legal', subcats: ['accounting'] }), 'AccountingService');
  assert.equal(seo.schemaBusinessType({ cat: 'legal', subcats: ['insurance'] }), 'LegalService');
  assert.equal(seo.schemaBusinessType({ cat: 'legal', subcats: ['notary', 'lawyer'] }), 'LegalService');
  assert.equal(seo.schemaBusinessType({ cat: 'beauty', subcats: ['massage'] }), 'HealthAndBeautyBusiness');
  assert.equal(seo.schemaBusinessType({ cat: 'beauty', subcats: ['hair', 'barber'] }), 'HairSalon');
  assert.equal(seo.schemaBusinessType({ cat: 'beauty', subcats: ['nails', 'brows'] }), 'NailSalon');
  assert.equal(seo.schemaBusinessType({ cat: 'beauty', subcats: ['nails', 'hair'] }), 'BeautySalon');
});

test('card seo image uses real business photo with icon-512 fallback', () => {
  const withPhoto = {
    ...plumber,
    photos: [{ url: 'https://cdn.example.com/shop-photo.jpg' }],
  };
  const seoWithPhoto = seo.buildSeo({ loc: withPhoto.id }, dataWith([withPhoto]));
  assert.equal(seoWithPhoto.image, 'https://cdn.example.com/shop-photo.jpg');
  const htmlWithPhoto = seo.injectSeoIntoHtml(
    '<html><head><meta property="og:image" content="https://www.mapfix.com.ua/icon-512.png"><meta name="twitter:image" content="https://www.mapfix.com.ua/icon-512.png"></head><body></body></html>',
    seoWithPhoto
  );
  assert.match(htmlWithPhoto, /property="og:image" content="https:\/\/cdn\.example\.com\/shop-photo\.jpg"/);
  assert.match(htmlWithPhoto, /name="twitter:image" content="https:\/\/cdn\.example\.com\/shop-photo\.jpg"/);

  const withoutPhoto = {
    ...plumber,
    photos: [{ url: 'https://www.mapfix.com.ua/icon-512.png' }],
  };
  const seoFallback = seo.buildSeo({ loc: withoutPhoto.id }, dataWith([withoutPhoto]));
  assert.match(seoFallback.image, /\/icon-512\.png$/);

  const catFallback = seo.seoForCategory('custom_cat', 'Категорія', '', '', '');
  assert.match(catFallback.image, /\/icon-512\.png$/);
});

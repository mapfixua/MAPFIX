'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const seo = require('../seo.js');

const CATALOG = {
  home: {
    name: 'Дім',
    subcats: {
      plumber: { name: 'Сантехнік' },
      electrician: { name: 'Електрик' },
      gas_appliances: { name: 'Газове обладнання (котли, колонки)' },
    },
  },
  repair: { name: 'Ремонт', subcats: { shoes: { name: 'Взуття' } } },
};
const CATEGORIES = Object.keys(CATALOG).map((key) => ({ key }));

function loc(id, cat, sub, lat, lng, address) {
  return { id, title: `Майстер ${id}`, cat, subcats: [sub], lat, lng, address };
}
const KOTS = [
  loc('k1', 'home', 'plumber', 50.4906, 30.3347, 'Коцюбинське'),
  loc('k2', 'home', 'plumber', 50.491, 30.335, 'Коцюбинське'),
  loc('k3', 'home', 'electrician', 50.4908, 30.3349, 'Коцюбинське'),
  loc('k4', 'home', 'electrician', 50.4909, 30.3351, 'Коцюбинське'),
  loc('c1', 'home', 'plumber', 50.45, 30.52, 'Київ, Хрещатик'),
  loc('c2', 'home', 'electrician', 50.44, 30.51, 'Київ, Поділ'),
];
const DATA = { masterCatalog: CATALOG, mockLocations: KOTS };

function page(landing) {
  const full = { loc: '', cat: '', area: '', sub: '', page: 1, ...landing };
  const built = seo.buildSeo(full, DATA);
  return { full, built };
}

test('Kotsiubynske uses «у», other districts keep «на»', () => {
  const { built } = page({ area: 'kotsiubynske', cat: 'home', sub: 'plumber' });
  assert.match(built.title + built.h1 + built.description, /у Коцюбинському/);
  assert.doesNotMatch(built.title + built.h1 + built.description, /на Коцюбинському/);
  const other = page({ area: 'sviatoshyn', cat: 'home', sub: 'plumber' }).built;
  assert.match(other.h1, / на /);
});

test('visible block: district service page has intro, FAQ, internal links and no invented masters', () => {
  const { full, built } = page({ area: 'kotsiubynske', cat: 'home', sub: 'plumber' });
  const html = seo.visibleSeoHtml(built, full, DATA);
  assert.match(html, /id="seoAbout"/);
  assert.match(html, /data-path="\/kyiv\/kotsiubynske\/home\/plumber"/);
  assert.match(html, /<dt>/);
  assert.match(html, /href="\/kyiv\/kotsiubynske\/home\/electrician"/);
  assert.match(html, /href="\/register\.html"/);
  // Sibling with zero cards must not be linked.
  assert.doesNotMatch(html, /gas_appliances/);
  assert.doesNotMatch(html, /undefined|NaN|\bnull\b/);
});

test('visible block text matches the FAQ in JSON-LD', () => {
  const { full, built } = page({ area: 'kotsiubynske', cat: 'home', sub: 'plumber' });
  const html = seo.visibleSeoHtml(built, full, DATA);
  const graph = seo.jsonLdGraph(built, full, DATA);
  const faq = graph['@graph'].find((n) => n['@type'] === 'FAQPage');
  if (faq) {
    for (const row of faq.mainEntity) {
      assert.ok(html.includes(row.name), row.name);
      assert.ok(html.includes(row.acceptedAnswer.text), row.acceptedAnswer.text);
    }
  }
});

test('no visible block on card pages and when there is nothing to say', () => {
  const card = { loc: 'k1', cat: '', area: '', sub: '', page: 1 };
  assert.equal(seo.visibleSeoHtml(seo.buildSeo(card, DATA), card, DATA), '');
});

test('empty subcategory: noindex, not in the sitemap, not linked from anywhere', () => {
  const landing = { loc: '', cat: 'home', area: '', sub: 'gas_appliances', page: 1 };
  assert.equal(seo.buildListing(landing, KOTS).noindex, true);
  const sm = seo.sitemapXml({
    categories: CATEGORIES,
    subcats: [{ cat: 'home', sub: 'gas_appliances' }],
    locations: KOTS,
  });
  assert.doesNotMatch(sm, /gas_appliances/);
  const home = page({ cat: 'home' });
  const crawler = seo.crawlerHtml(home.built, home.full, DATA);
  assert.doesNotMatch(crawler, /gas_appliances/);
  assert.doesNotMatch(seo.visibleSeoHtml(home.built, home.full, DATA), /gas_appliances/);
});

test('subcategory with real cards enters the sitemap for the city and an indexable district', () => {
  const gas = [
    loc('g1', 'home', 'gas_appliances', 50.4906, 30.3347, 'Коцюбинське'),
    loc('g2', 'home', 'gas_appliances', 50.491, 30.335, 'Коцюбинське'),
    loc('g3', 'home', 'gas_appliances', 50.45, 30.52, 'Київ, Хрещатик'),
  ];
  const sm = seo.sitemapXml({
    categories: CATEGORIES,
    subcats: [{ cat: 'home', sub: 'gas_appliances' }],
    locations: [...KOTS, ...gas],
  });
  assert.match(sm, /\/kyiv\/home\/gas_appliances</);
  assert.match(sm, /\/kyiv\/kotsiubynske\/home\/gas_appliances</);
});

test('sitemap never lists the legacy /kotsyubynske URLs or noindex pages', () => {
  const sm = seo.sitemapXml({ categories: CATEGORIES, locations: KOTS });
  assert.doesNotMatch(sm, /\/kotsyubynske/);
  const locs = [...sm.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  assert.equal(new Set(locs).size, locs.length);
});

test('legacy /kotsyubynske paths still map to the canonical /kyiv/kotsiubynske paths', () => {
  assert.equal(seo.kotsyubynskeToKyivPath(null, ''), '/kyiv/kotsiubynske');
  assert.equal(seo.kotsyubynskeToKyivPath(null, 'remont'), '/kyiv/kotsiubynske/repair');
  assert.equal(seo.canonicalPath({ area: 'kotsiubynske' }), '/kyiv/kotsiubynske');
});

test('structured data: Kotsiubynske card is not tagged as Київ', () => {
  const card = { ...KOTS[0], address: 'вул. Тестова 1, Коцюбинське' };
  const data = { masterCatalog: CATALOG, mockLocations: [card] };
  const landing = { loc: card.id, cat: '', area: '', sub: '', page: 1 };
  const graph = JSON.stringify(seo.jsonLdGraph(seo.buildSeo(landing, data), landing, data));
  assert.match(graph, /"addressLocality":"Коцюбинське"/);
  assert.match(graph, /Київська область/);
});

test('card title clips only the business name and keeps type, place and brand', () => {
  const long = { ...KOTS[0], title: 'Дуже довга назва сервісного центру з ремонту побутової техніки та кондиціонерів' };
  const data = { masterCatalog: CATALOG, mockLocations: [long] };
  const built = seo.buildSeo({ loc: long.id, cat: '', area: '', sub: '', page: 1 }, data);
  assert.ok(built.title.startsWith('Дуже довга назва'));
  assert.ok(built.title.length <= 70, built.title);
  // Only the business name may be clipped: the service type, the place and the brand always stay.
  assert.match(built.title, /: сантехнік, Коцюбинське \| Mapfix$/);
});

test('client mirrors the «у Коцюбинському» wording and mounts #seoAbout', () => {
  const app = fs.readFileSync(path.join(__dirname, '../public/js/mapfix-app.js'), 'utf8');
  assert.match(app, /at: 'у Коцюбинському'/);
  assert.match(app, /getElementById\('seoAbout'\)/);
  const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');
  assert.ok(html.includes('<!--MAPFIX_SEO_VISIBLE-->'));
});

// Public prices from real cards (Novix-like): numeric prices drive the snippet and the block; «за домовленістю» does not.
const NOVIX = {
  id: 'loc-novix',
  title: 'Novix',
  cat: 'repair',
  subcats: ['phones', 'computers', 'appliances'],
  lat: 50.4911,
  lng: 30.3313,
  address: 'вулиця Пономарьова, 2, Коцюбинське',
  prices: {
    'Заміна акумулятора': '400 грн',
    'Заміна дисплея / скла': '900 грн',
    'Діагностика смартфона': '0 грн',
    'Встановлення Windows / ПЗ': '400 грн',
    'Заміна HDD/SSD / збільшення памʼяті': '250 грн',
    'Ремонт дрібної побутової техніки': '500 грн',
  },
};
const KIT = {
  id: 'loc-kit',
  title: 'Kit: ремонт великої побутової техніки',
  cat: 'repair',
  subcats: ['appliances'],
  lat: 50.4912,
  lng: 30.3315,
  address: 'вулиця Пономарьова, 2/2, Коцюбинське',
  prices: { 'Ремонт пральної машини': 'за домовленістю', 'Ремонт бойлера': 'за домовленістю' },
};
const REPAIR_CATALOG = {
  repair: {
    name: 'Ремонт техніки',
    subcats: { phones: { name: 'Телефони' }, computers: { name: 'Компʼютери' }, appliances: { name: 'Побутова техніка' } },
  },
};
const filler = (id, sub) => loc(id, 'repair', sub, 50.4905, 30.334, 'Коцюбинське');
const REPAIR_DATA = {
  masterCatalog: REPAIR_CATALOG,
  mockLocations: [NOVIX, KIT, filler('f1', 'phones'), filler('f2', 'computers'), loc('far', 'repair', 'phones', 50.45, 30.52, 'Київ')],
};

test('repair pages in Kotsiubynske: title and description carry the lowest numeric price from cards', () => {
  const phones = seo.buildSeo({ loc: '', cat: 'repair', area: 'kotsiubynske', sub: 'phones', page: 1 }, REPAIR_DATA);
  assert.match(phones.title, /^Ремонт телефонів у Коцюбинському — від 400 грн \| Mapfix$/);
  assert.match(phones.description, /від 400 грн/);
  assert.ok(phones.description.length <= 160);
  const computers = seo.buildSeo({ loc: '', cat: 'repair', area: 'kotsiubynske', sub: 'computers', page: 1 }, REPAIR_DATA);
  assert.match(computers.title, /від 250 грн/);
  // Appliance prices on the card are for small appliances only: the snippet must not promise a washing-machine price.
  const appliances = seo.buildSeo({ loc: '', cat: 'repair', area: 'kotsiubynske', sub: 'appliances', page: 1 }, REPAIR_DATA);
  assert.doesNotMatch(appliances.title, /\d+ грн/);
  assert.doesNotMatch(appliances.description, /\d+ грн/);
});

test('repair pages show the cards with their own prices, text prices as written', () => {
  const landing = { loc: '', cat: 'repair', area: 'kotsiubynske', sub: 'appliances', page: 1 };
  const built = seo.buildSeo(landing, REPAIR_DATA);
  const html = seo.visibleSeoHtml(built, landing, REPAIR_DATA);
  assert.match(html, /href="\/p\/loc-novix"/);
  assert.match(html, /Ремонт дрібної побутової техніки/);
  assert.match(html, /href="\/p\/loc-kit"/);
  assert.match(html, /Ремонт пральної машини[\s\S]*за домовленістю/);
  // Phone prices of the same card do not leak into the appliances page.
  assert.doesNotMatch(html, /Заміна дисплея/);
  const phones = { ...landing, sub: 'phones' };
  const phonesHtml = seo.visibleSeoHtml(seo.buildSeo(phones, REPAIR_DATA), phones, REPAIR_DATA);
  assert.match(phonesHtml, /Діагностика смартфона/);
  assert.doesNotMatch(phonesHtml, /Windows/);
});

test('no card prices, no price block and no price in the snippet', () => {
  const data = { masterCatalog: REPAIR_CATALOG, mockLocations: [filler('f1', 'phones'), filler('f2', 'phones'), loc('far', 'repair', 'phones', 50.45, 30.52, 'Київ')] };
  const landing = { loc: '', cat: 'repair', area: 'kotsiubynske', sub: 'phones', page: 1 };
  const built = seo.buildSeo(landing, data);
  assert.doesNotMatch(built.title, /грн/);
  assert.doesNotMatch(seo.visibleSeoHtml(built, landing, data), /Послуги й ціни з карток/);
});

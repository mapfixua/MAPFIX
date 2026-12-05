'use strict';

require('./env.js');

const test = require('node:test');
const assert = require('node:assert/strict');
const seo = require('../seo.js');
const { cardCompleteness } = require('../card-completeness.js');
const metrics = require('../contact-metrics.js');

const catalog = {
  repair: { name: 'Ремонт', subcats: { appliances: { name: 'Ремонт побутової техніки' } } },
  home: { name: 'Дім та Майстри', subcats: { plumber: { name: 'Сантехнік' } } },
};

const novix = {
  id: 'loc-novix',
  title: 'Novix',
  cat: 'repair',
  subcats: ['appliances'],
  lat: 50.4883,
  lng: 30.3376,
  address: 'вулиця Пономарьова, 2, Коцюбинське',
  phone: '+380682936349',
  providerId: 'u1',
  text: 'Ремонт дрібної побутової техніки: праски, парогенератори, чайники. Діагностика на місці.',
  schedule: { 'Пн-Пт': '09:00 - 18:00', Сб: '10:00 - 15:00' },
  prices: { 'Ремонт дрібної побутової техніки': 'від 300 грн', 'Діагностика побутової техніки': '200', 'Заміна шнура': 'за домовленістю' },
  photos: [{ url: 'https://example.com/novix.jpg' }],
};

function data(locs) {
  return { masterCatalog: catalog, mockLocations: locs };
}

test('card JSON-LD: subtype, areaServed, priceRange, offers and expanded weekday ranges', () => {
  const landing = { loc: novix.id };
  const graph = seo.jsonLdGraph(seo.buildSeo(landing, data([novix])), landing, data([novix]));
  const biz = graph['@graph'].find((node) => String(node['@id'] || '').endsWith('#biz'));
  assert.equal(biz['@type'], 'LocalBusiness');
  assert.equal(biz.areaServed.name, 'Коцюбинське');
  assert.equal(biz.priceRange, '200–300 UAH');
  assert.equal(biz.makesOffer.length, 3);
  const diag = biz.makesOffer.find((o) => o.itemOffered.name === 'Діагностика побутової техніки');
  assert.equal(diag.price, 200);
  assert.equal(diag.priceCurrency, 'UAH');
  const from = biz.makesOffer.find((o) => o.itemOffered.name === 'Ремонт дрібної побутової техніки');
  assert.equal(from.priceSpecification.minPrice, 300);
  const noPrice = biz.makesOffer.find((o) => o.itemOffered.name === 'Заміна шнура');
  assert.equal(noPrice.price, undefined);
  const week = biz.openingHoursSpecification.find((s) => Array.isArray(s.dayOfWeek));
  assert.deepEqual(week.dayOfWeek, ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday']);
  assert.ok(biz.openingHoursSpecification.some((s) => s.dayOfWeek === 'Saturday'));
});

test('plumber card gets the Plumber subtype', () => {
  const loc = { ...novix, id: 'loc-p', cat: 'home', subcats: ['plumber'], prices: {} };
  const landing = { loc: loc.id };
  const graph = seo.jsonLdGraph(seo.buildSeo(landing, data([loc])), landing, data([loc]));
  const biz = graph['@graph'].find((node) => String(node['@id'] || '').endsWith('#biz'));
  assert.equal(biz['@type'], 'Plumber');
  assert.equal(biz.makesOffer, undefined);
});

test('natural FAQ names real cards only and asks nothing when there are none', () => {
  const rows = seo.__naturalFaqRows({ name: 'Ремонт побутової техніки', where: 'у Коцюбинському', list: [novix], topicKey: 'repair/appliances' });
  assert.match(rows[0].q, /Ремонт побутової техніки у Коцюбинському: до кого звернутися\?/);
  assert.match(rows[0].a, /Novix \(вулиця Пономарьова, 2, \+380682936349\)/);
  assert.equal(seo.__naturalFaqRows({ name: 'Сантехнік', where: 'у Коцюбинському', list: [] }).length, 0);
});

test('completeness: seven parts, hint names what is missing', () => {
  const full = cardCompleteness(novix);
  assert.equal(full.percent, 100);
  const bare = cardCompleteness({ title: 'Нарощування вій', phone: '+380500425623', subcats: ['brows'], schedule: { 'Пн-Пт': '09:00 - 18:00' }, prices: { 'Вії': 'за домовленістю' } });
  assert.equal(bare.percent, 57);
  assert.deepEqual(bare.missing, ['prices', 'photo', 'description']);
  assert.match(bare.hint, /^Картка заповнена на 57%\. Додайте ціни на послуги, фото і опис/);
});

test('contact metrics: channels, session conversion and bot claims inherit the card channel', () => {
  assert.equal(metrics.channelOf({ utm_source: 'tg_invite' }), 'tg_invite');
  assert.equal(metrics.channelOf({ utm_source: 'fb_group' }), 'facebook');
  assert.equal(metrics.channelOf({ referrer_host: 'google.com' }), 'google');
  assert.equal(metrics.channelOf({ referrer_host: 'lm.facebook.com' }), 'facebook');
  assert.equal(metrics.channelOf({}), 'direct');
  const t = (m) => `2026-12-0${m}T10:00:00Z`;
  const rows = [
    { id: 1, created_at: t(1), event_type: 'page_view', session_id: 's1', utm_source: 'ktsb' },
    { id: 2, created_at: t(1), event_type: 'view', session_id: 's1', location_id: 'loc-novix' },
    { id: 3, created_at: t(1), event_type: 'call', session_id: 's1', location_id: 'loc-novix' },
    { id: 4, created_at: t(2), event_type: 'page_view', session_id: 's2', referrer_host: 'google.com' },
    { id: 5, created_at: t(2), event_type: 'view', session_id: 's2', location_id: 'loc-x' },
    { id: 6, created_at: t(3), event_type: 'view', session_id: 's3', utm_source: 'tg_invite', location_id: 'loc-x' },
    { id: 7, created_at: t(3), event_type: 'claim_cta_click', session_id: 's3', utm_source: 'tg_invite', location_id: 'loc-x' },
    { id: 8, created_at: t(4), event_type: 'claim_tg_start', session_id: 'tg:42', location_id: 'loc-x' },
    { id: 9, created_at: t(4), event_type: 'claim_success', session_id: 'tg:42', location_id: 'loc-x' },
    { id: 10, created_at: t(4), event_type: 'call', session_id: 's9', path: '/admin', user_role: 'admin', location_id: 'loc-x' },
  ];
  const out = metrics.buildContactMetrics(rows, { locations: [{ id: 'loc-novix', title: 'Novix' }] });
  const by = Object.fromEntries(out.channels.map((c) => [c.key, c]));
  assert.equal(by.ktsb.calls, 1);
  assert.equal(by.ktsb.visitToContact, 100);
  assert.equal(by.google.viewToContact, 0);
  assert.equal(by.tg_invite.claimClicks, 1);
  assert.equal(by.tg_invite.claimTgStarts, 1);
  assert.equal(by.tg_invite.claimSuccess, 1);
  assert.equal(out.totals.calls, 1, 'admin traffic is ignored');
  assert.equal(out.totals.visits, 3);
  assert.equal(out.cards[0].title, 'Novix');
  assert.equal(out.weeks[0].week, '2026-11-30');
});

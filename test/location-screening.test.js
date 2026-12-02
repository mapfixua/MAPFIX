'use strict';

require('./env.js');
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  screenLocation,
  buildScreeningIndex,
  toScreeningInput,
  _internals,
} = require('../location-screening.js');
const { applyScreening, approvable } = require('../import-candidates-store.js');
const { selectPublishable } = require('../places-publish.js');
const { mergeLocations } = require('../places-import.js');

const verdict = (loc, ctx) => screenLocation(loc, ctx).verdict;
const codes = (loc, ctx) => screenLocation(loc, ctx).codes;

test('18+ / intimate wording is blocked (uk, ru, en)', () => {
  for (const title of [
    'Erotic massage Kiev salon, nuru , body',
    'Еротичний масаж',
    'Эротический массаж Киев',
    'Інтим салон',
    'Секс-шоп Амур',
    'Escort Kyiv',
    'Ескорт послуги',
    'Салон 18+',
    'Тантричний масаж',
    'Strip club Kyiv',
  ]) {
    assert.equal(verdict({ title }), 'block', title);
    assert.ok(codes({ title }).includes('adult_content'), title);
  }
});

test('word boundaries: no false hits on ordinary names', () => {
  for (const title of [
    'Стоматологія Light Dental Clinic',
    'Hero Gym',
    'Sexton Auto',
    'Essex Service',
    'Ecoline',
    'Сексологія клініка',
    'Aura Spa — масаж Київ | SPA та хаммам',
    'Магазин Тестер',
    'Протестант',
    'Тест-драйв Київ',
    'Склад меблів Складання',
    'Займаємось ремонтом',
    'Мікрохвильова піч ремонт',
    'Ford Escort сервіс',
    'Школа',
    'Масаж/шугарінг/воскова епіляція ,Коцюбинське',
  ]) {
    const v = verdict({ title });
    assert.notEqual(v, 'block', `${title} must not be blocked`);
  }
  assert.equal(verdict({ title: 'Стоматологія Light Dental Clinic' }), 'ok');
  assert.equal(verdict({ title: 'Hero Gym', cat: 'sport' }), 'ok');
});

test('intimate medical wording is only review', () => {
  assert.equal(verdict({ title: 'Інтимна гігієна: гінекологія' }), 'review');
});

test('relax / body massage in the name is review, not block', () => {
  assert.equal(verdict({ title: 'Relax Studio' }), 'review');
  assert.equal(verdict({ title: 'Body massage Kyiv' }), 'review');
});

test('test and demo names', () => {
  assert.equal(verdict({ title: 'Test QA Biz' }), 'block');
  assert.equal(verdict({ title: 'Test Admin Biz' }), 'block');
  assert.equal(verdict({ title: 'Тест' }), 'block');
  assert.equal(verdict({ title: 'Demo салон' }), 'block');
  assert.equal(verdict({ title: 'Тест центр ПЛР діагностика Київ' }), 'review');
  assert.equal(verdict({ title: 'Test Kitchen Restaurant Bar Club' }), 'review');
});

test('casino, pawn shops, micro-loans, alcohol and tobacco', () => {
  for (const title of ['Казино Royal', 'Ломбард Золото', 'Мікрозайм онлайн', 'Casino Vegas', 'Алкомаркет Нічний', 'Тютюновий магазин']) {
    assert.equal(verdict({ title }), 'block', title);
  }
  assert.equal(verdict({ title: 'Вейп шоп' }), 'review');
  assert.equal(verdict({ title: 'Кальянна Дим' }), 'review');
});

test('esoterica, warehouses and dumps are review', () => {
  assert.equal(verdict({ title: 'Кармолог, матриця долі, консультант' }), 'review');
  assert.equal(verdict({ title: 'Гадання на картах Таро' }), 'review');
  assert.equal(verdict({ title: 'Склад енергетичного обладнання' }), 'review');
  assert.deepEqual(codes({ title: 'House clean', address: 'DH - Звалище, Київ' }), ['not_a_service']);
  assert.equal(verdict({ title: 'Складання меблів' }), 'ok');
});

test('category must fit the name', () => {
  assert.deepEqual(codes({ title: 'PLAN D Кловська: салон лазерної епіляції', cat: 'auto' }), ['category_mismatch']);
  assert.deepEqual(codes({ title: 'СТО Автосервис Auto Club Diesel', cat: 'rental' }), ['category_mismatch']);
  assert.equal(verdict({ title: 'Школа', cat: 'sport' }), 'ok');
  assert.equal(verdict({ title: 'Школа', cat: 'medical' }), 'review');
  assert.equal(verdict({ title: 'Шиномонтаж 24/7', cat: 'beauty' }), 'review');
  assert.equal(verdict({ title: 'Ремонт кондиціонерів', cat: 'home' }), 'ok');
  assert.equal(verdict({ title: 'Ремонт телефонів Novix', cat: 'repair' }), 'ok');
  assert.equal(verdict({ title: 'Стоматологія', cat: 'beauty' }), 'review');
  assert.equal(verdict({ title: 'Масаж Шугаринг Воскова епіляція', cat: 'beauty' }), 'ok');
  // lowercase «сто» is the number 100
  assert.equal(verdict({ title: 'Сто квітів', cat: 'home' }), 'ok');
  assert.equal(verdict({ title: 'Назва без підказок', cat: 'anything' }), 'ok');
});

test('business status', () => {
  assert.equal(verdict({ title: 'Кафе', businessStatus: 'OPERATIONAL' }), 'ok');
  assert.equal(verdict({ title: 'Кафе' }), 'ok');
  assert.equal(verdict({ title: 'Кафе', business_status: 'CLOSED_PERMANENTLY' }), 'block');
  assert.equal(verdict({ title: 'Кафе', business_status: 'CLOSED_TEMPORARILY' }), 'review');
});

const existing = [
  { id: 'a', title: 'Novix', phone: '+380631112233', address: 'вулиця Пономарьова, 2, Коцюбинське', lat: 50.49, lng: 30.33 },
  { id: 'b', title: 'Astra Dent ВДНГ', phone: '0442223333', address: 'пр-т Науки, 1, Київ', lat: 50.4, lng: 30.5 },
  { id: 'gone', title: 'Видалена картка', phone: '+380670000001', address: 'вулиця Тестова, 5, Київ', deletedAt: '2026-01-01' },
];

test('duplicates: phone, name+address, nearby same name', () => {
  // same normalized phone in another format, same place
  const dupPhone = screenLocation(
    { id: 'n1', title: 'Інша назва', phone: '063 111 22 33', address: 'вул. Пономарьова 2', lat: 50.4901, lng: 30.3301 },
    { existing }
  );
  assert.equal(dupPhone.verdict, 'block');
  assert.ok(dupPhone.codes.includes('duplicate_phone'));
  // same title + address, different spelling of the street
  const dupAddr = screenLocation(
    { id: 'n2', title: 'NOVIX', phone: '', address: 'Пономарьова вулиця, 2, Київ, Україна, 08298' },
    { existing }
  );
  assert.equal(dupAddr.verdict, 'block');
  assert.ok(dupAddr.codes.includes('duplicate_name_address'));
  // same name within 100 m
  assert.ok(codes({ id: 'n3', title: 'Novix', address: '', lat: 50.49005, lng: 30.33005 }, { existing }).includes('duplicate_name_nearby'));
  // same phone 3 km away: a chain branch, not a duplicate
  assert.equal(
    verdict({ id: 'n4', title: 'Astra Dent Оболонь', phone: '+380442223333', address: 'Оболонь, 5', lat: 50.43, lng: 30.5 }, { existing }),
    'ok'
  );
  // same phone, about 1 km away: worth a look
  assert.equal(
    verdict({ id: 'n5', title: 'Astra Dent Лівобережна', phone: '+380442223333', address: 'Інша, 9', lat: 50.409, lng: 30.5 }, { existing }),
    'review'
  );
  // deleted cards are not duplicates here (places-dedup handles deleted ones)
  assert.equal(verdict({ id: 'n6', title: 'Видалена картка', address: 'вулиця Тестова, 5, Київ' }, { existing }), 'ok');
});

test('a location does not duplicate itself and same google place is itself', () => {
  assert.equal(verdict(existing[0], { existing }), 'ok');
  assert.equal(
    verdict({ place_id: 'p1', proposed_title: 'X Studio', proposed_phone: '+380501234567' }, {
      existing: [{ id: 'z', googlePlaceId: 'p1', title: 'X Studio', phone: '+380501234567' }],
    }),
    'ok'
  );
});

test('index can be reused and only/skip restrict the checks', () => {
  const index = buildScreeningIndex(existing);
  assert.equal(verdict({ id: 'q', title: 'Novix', address: 'вулиця Пономарьова, 2' }, { index }), 'block');
  assert.equal(verdict({ title: 'Test QA Biz' }, { skip: ['test_name'] }), 'ok');
  assert.equal(verdict({ title: 'Test QA Biz', cat: 'auto' }, { only: ['adult_content'] }), 'ok');
  assert.equal(verdict({ title: 'Erotic massage' }, { only: ['adult_content'] }), 'block');
});

test('import_candidates rows are understood and input is not mutated', () => {
  const row = {
    place_id: 'osm:node/1',
    proposed_title: 'Night Club Eros nuru',
    proposed_cat: 'beauty',
    proposed_address: 'вулиця Прорізна, 11',
    business_status: 'CLOSED_PERMANENTLY',
    verification: { description: 'Тест' },
  };
  const snapshot = JSON.stringify(row);
  const result = screenLocation(row);
  assert.equal(result.verdict, 'block');
  assert.ok(result.codes.includes('business_status'));
  assert.equal(JSON.stringify(row), snapshot);
  assert.equal(toScreeningInput(row).title, 'Night Club Eros nuru');
});

test('phone helpers fold formats', () => {
  assert.equal(_internals.phoneKey('(063) 111-22-33'), '+380631112233');
  assert.equal(_internals.phoneKey('123'), '');
  assert.equal(_internals.addressKey('Київ, Україна, 02000'), '');
});

// ---- wiring: import_candidates store

const baseCandidate = {
  place_id: 'places/1',
  wave: 'A',
  proposed_cat: 'beauty',
  proposed_title: 'Салон Nail Studio',
  proposed_address: 'вулиця Доківська, 10',
  proposed_lat: 50.49,
  proposed_lng: 30.33,
  status: 'pending',
  needs_review: false,
  dedup_status: 'new',
};

test('candidates: block is rejected with a reason and can never be approved', () => {
  const screened = applyScreening({ ...baseCandidate, proposed_title: 'Erotic massage nuru' });
  assert.equal(screened.status, 'rejected');
  assert.match(screened.rejectReason, /^screening_block: adult_content/);
  assert.equal(screened.verification.screening.verdict, 'block');
  assert.equal(
    approvable({ status: 'pending', dedup_status: 'new', verification: screened.verification }),
    false
  );
});

test('candidates: review stays pending but is forced to manual review', () => {
  const screened = applyScreening({ ...baseCandidate, proposed_title: 'Склад обладнання' });
  assert.equal(screened.status, 'pending');
  assert.equal(screened.needsReview, true);
  assert.equal(screened.verification.screening.verdict, 'review');
  // a person may still approve a single review row, but bulk approve skips it
  assert.equal(approvable({ status: 'pending', dedup_status: 'new', verification: screened.verification }), true);
});

test('candidates: clean rows are untouched and keep their verification', () => {
  const screened = applyScreening({ ...baseCandidate, verification: { sources: ['x'] } });
  assert.equal(screened.status, 'pending');
  assert.equal(screened.needsReview, false);
  assert.equal(screened.rejectReason, null);
  assert.deepEqual(screened.verification.sources, ['x']);
  assert.equal(screened.verification.screening.verdict, 'ok');
});

test('candidates: live duplicates are caught when locations are supplied', () => {
  const screened = applyScreening(
    { ...baseCandidate, proposed_title: 'Novix', proposed_address: 'вулиця Пономарьова, 2, Коцюбинське' },
    existing
  );
  assert.equal(screened.status, 'rejected');
  assert.match(screened.rejectReason, /duplicate_name_address/);
});

// ---- wiring: publish gate

test('publish: an approved candidate that screening blocks is skipped', () => {
  const approved = (extra) => ({
    id: 'c1',
    status: 'approved',
    dedup_status: 'new',
    place_id: 'places/xyz',
    proposed_cat: 'beauty',
    proposed_title: 'Nuru massage',
    proposed_lat: 50.4,
    proposed_lng: 30.4,
    proposed_phone: '',
    proposed_address: 'вулиця Прорізна, 11',
    ...extra,
  });
  const { created, skipped } = selectPublishable([approved()], [], {});
  assert.equal(created.length, 0);
  assert.match(skipped[0].reason, /^screening_block/);
  const ok = selectPublishable([approved({ place_id: 'places/ok', proposed_title: 'Nail Studio' })], [], {});
  assert.equal(ok.created.length, 1);
});

// ---- wiring: mergeLocations (admin imports, google_maps_url, city_gemini, telegram_ads, excel)

const mk = (id, title, extra = {}) => ({ id, title, lat: 50.4 + Math.random() / 100, lng: 30.4, cat: 'beauty', phone: '', address: '', ...extra });

test('mergeLocations: strict keeps block and review off the map; allowReview adds review only', () => {
  const incoming = [mk('i1', 'Nuru Erotic'), mk('i2', 'Склад обладнання'), mk('i3', 'Nail Studio')];
  const strict = mergeLocations([], incoming);
  assert.deepEqual(strict.added, ['i3']);
  assert.deepEqual(strict.skipped.map((s) => [s.id, s.reason]), [
    ['i1', 'screening_block'],
    ['i2', 'screening_review'],
  ]);
  assert.equal(strict.skipped[0].screening.verdict, 'block');

  const allowed = mergeLocations([], incoming, { allowReview: true });
  assert.deepEqual(allowed.added, ['i2', 'i3']);
  assert.equal(allowed.flagged[0].id, 'i2');
});

test('mergeLocations: masters (screening block) are refused only for block', () => {
  const incoming = [mk('m1', 'Casino'), mk('m2', 'Склад обладнання')];
  const merged = mergeLocations([], incoming, { screening: 'block' });
  assert.deepEqual(merged.added, ['m2']);
  assert.equal(merged.flagged.length, 1);
});

test('mergeLocations: screening can be switched off and later items see earlier ones', () => {
  assert.deepEqual(mergeLocations([], [mk('o1', 'Casino')], { screening: 'off' }).added, ['o1']);
  const same = mergeLocations(
    [],
    [
      mk('d1', 'Studio Alpha', { phone: '', address: 'вулиця Доківська, 10', lat: 50.1, lng: 30.1 }),
      mk('d2', 'Studio Alpha', { phone: '', address: 'Доківська вулиця, 10, Київ', lat: 50.2, lng: 30.2 }),
    ]
  );
  assert.deepEqual(same.added, ['d1']);
  assert.equal(same.skipped[0].reason, 'screening_block');
});

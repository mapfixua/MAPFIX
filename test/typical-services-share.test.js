'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const templates = require('../public/typical-services.json');
const typical = require('../public/js/typical-services.js');
const share = require('../public/js/master-share.js');
const { formatStoredPrice } = require('../price-label.js');

const root = path.join(__dirname, '..');
function read(rel) {
  return fs.readFileSync(path.join(root, rel), 'utf8');
}

test('typical services are a static CDN file with five Kyiv templates', () => {
  const api = typical.create(templates);
  assert.equal(typical.url, '/typical-services.json');
  assert.deepEqual(
    api.categories.map((cat) => cat.label),
    ['Сантехнік', 'Електрик', 'Манікюр', 'Шиномонтаж', 'Ремонт техніки']
  );
  const raw = read('public/typical-services.json');
  assert.equal(raw.includes('—'), false);
  assert.equal(raw.toLowerCase().includes('коцюбин'), false);
  api.categories.forEach((cat) => {
    assert.ok(cat.services.length >= 6 && cat.services.length <= 8, cat.label);
    cat.services.forEach((row) => {
      assert.match(row.name, /[А-ЯІЇЄҐа-яіїєґ]/);
      assert.match(row.price, /^від \d+ до \d+ грн$/);
    });
  });
});

test('category detection uses the card, otherwise the master picks', () => {
  const api = typical.create(templates);
  assert.equal(api.detect({ subcats: ['plumber'], title: 'Майстер' }).id, 'plumber');
  assert.equal(api.detect({ subcats: ['electrician'] }).id, 'electrician');
  assert.equal(api.detect({ subcats: ['nails'], title: 'Студія' }).id, 'manicure');
  assert.equal(api.detect({ subcats: ['tyres'] }).id, 'tires');
  assert.equal(api.detect({ subcats: ['appliances'], title: 'Сервіс' }).id, 'appliances');
  assert.equal(api.detect({ title: 'Сантехнік Іван', text: 'Виїзд по Києву' }).id, 'plumber');
  assert.equal(api.detect({ title: 'Електрик Юрій' }).id, 'electrician');
  assert.equal(api.detect({ title: 'Автоелектрик' }), null);
  assert.equal(api.detect({ title: 'Перукарня', subcats: ['hair'] }), null);
  assert.equal(
    api.detect({ title: 'Сантехнік і електрик', subcats: ['plumber', 'electrician'] }),
    null
  );
});

test('templates append into the price lines and do not replace a price the master already set', () => {
  const api = typical.create(templates);
  const existing = { 'Заміна змішувача': '900 грн' };
  const applied = api.appendPrices(existing, 'plumber');
  assert.equal(applied.prices['Заміна змішувача'], '900 грн');
  assert.equal(applied.added.includes('Заміна змішувача'), false);
  assert.ok(applied.added.includes('Виклик майстра'));
  const lines = typical.formatLines({ 'Виклик майстра': applied.prices['Виклик майстра'] });
  assert.equal(lines, 'Виклик майстра: від 400 до 700 грн');
  assert.deepEqual(typical.parseLines(lines + '\nЗаміна змішувача: 900 грн'), {
    'Виклик майстра': 'від 400 до 700 грн',
    'Заміна змішувача': '900 грн',
  });
  const again = api.appendPrices(applied.prices, 'plumber');
  assert.equal(again.added.length, 0);
});

test('stored price keeps a range and still formats a single amount', () => {
  assert.equal(formatStoredPrice('650'), '650 грн');
  assert.equal(formatStoredPrice('1 200 грн'), '1 200 грн');
  assert.equal(formatStoredPrice('від 500 грн'), 'від 500 грн');
  assert.equal(formatStoredPrice('від 400 до 700 грн'), 'від 400 до 700 грн');
  assert.equal(formatStoredPrice('від 1600 до 3200 грн'), 'від 1 600 до 3 200 грн');
  assert.throws(() => formatStoredPrice('за домовленістю'), /INVALID_PRICE/);
});

test('share block is a short Kyiv text with the claim UTM link and two buttons', () => {
  const url = share.cardShareUrl('loc 1', 'https://www.mapfix.com.ua');
  assert.equal(
    url,
    'https://www.mapfix.com.ua/p/loc%201?utm_source=master_share&utm_medium=social&utm_campaign=claim'
  );
  const text = share.shareText({ title: 'Сантехнік Іван', url });
  const lines = text.split('\n');
  assert.equal(lines.length, 4);
  assert.match(lines[0], /Сантехнік Іван/);
  assert.match(text, /Київ/);
  assert.equal(text.includes('—'), false);
  assert.equal(text.toLowerCase().includes('коцюбин'), false);
  assert.equal(lines[3], url);
  const html = share.blockHtml({
    locationId: 'loc 1',
    title: 'Сантехнік Іван',
    origin: 'https://www.mapfix.com.ua',
    lead: 'Картку забрано. Надішліть посилання клієнтам.',
  });
  assert.match(html, /Поділитись/);
  assert.match(html, /Скопіювати текст/);
  assert.match(html, /data-share-action="share"/);
  assert.match(html, /data-share-action="copy"/);
  assert.match(html, /utm_source=master_share/);
  assert.match(html, /utm_medium=social/);
  assert.match(html, /utm_campaign=claim/);
  assert.equal(html.includes('—'), false);
});

test('editor loads the static template and claim success shows the share block', () => {
  const admin = read('public/admin.html');
  const app = read('public/js/mapfix-app.js');
  const index = read('public/index.html');
  const register = read('public/register.html');
  assert.match(admin, /Підставити типові послуги/);
  assert.match(admin, /id="locPricesLines"/);
  assert.match(admin, /MapfixTypicalServices\.url/);
  assert.match(admin, /mergeTypicalPriceLines\(buildPricesPayload\(\)\)/);
  assert.match(admin, /fetch\(window\.MapfixTypicalServices\.url\)/);
  assert.equal(app.includes('typical-services'), false);
  assert.equal(app.includes('/api/data'), true);
  assert.match(app, /noteClaimShare/);
  assert.match(app, /masterShareHtmlFor/);
  assert.match(app, /від \$\{group\(range\[1\]\)\} до \$\{group\(range\[2\]\)\} грн/);
  assert.match(index, /\/js\/master-share\.js/);
  assert.match(register, /registerShareSlot/);
  assert.match(register, /MapfixMasterShare\.blockHtml/);
  assert.match(read('server.js'), /locations: claimedOnRegister\.map\(publicClaimPreview\)/);
  assert.match(read('claim-telegram-apply.js'), /shareLoc=/);
});

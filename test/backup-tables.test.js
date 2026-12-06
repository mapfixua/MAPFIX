'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { rowsToCsv, assertRestoreAllowed, PROD_REF } = require('../scripts/backup-tables.js');

test('user csv drops password hashes', () => {
  const csv = rowsToCsv(
    [{ id: 'u1', login: 'anna', passwordHash: 'secret-hash', phone: '+380501112233' }],
    { omit: /password|token|secret|hash/i }
  );
  assert.match(csv, /anna/);
  assert.match(csv, /\+380501112233/);
  assert.doesNotMatch(csv, /secret-hash/);
  assert.doesNotMatch(csv, /passwordHash/);
});

test('csv quotes commas and quotes', () => {
  const csv = rowsToCsv([{ title: 'Кафе "А"', address: 'вул. А, 1' }]);
  assert.match(csv, /"Кафе ""А"""/);
  assert.match(csv, /"вул\. А, 1"/);
});

test('restore refuses a bare production host', () => {
  assert.equal(assertRestoreAllowed({ confirm: 'no', url: 'https://example.supabase.co' }).ok, false);
  const prod = assertRestoreAllowed({
    confirm: 'RESTORE',
    url: `https://${PROD_REF}.supabase.co`,
  });
  assert.equal(prod.ok, false);
  assert.match(prod.error, /прод/);
  assert.equal(
    assertRestoreAllowed({
      confirm: 'RESTORE',
      url: `https://${PROD_REF}.supabase.co`,
      allowProduction: true,
    }).ok,
    true
  );
});

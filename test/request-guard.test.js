'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { sanitizeValue, DEFAULT_LIMITS } = require('../request-guard.js');
const { safeClientMessage } = require('../http-errors.js');

test('api bodies drop prototype keys, null bytes and huge strings', () => {
  const body = sanitizeValue(
    {
      __proto__: { admin: true },
      constructor: { polluted: true },
      name: 'Майстер\u0000',
      note: 'я'.repeat(DEFAULT_LIMITS.maxString + 50),
      n: NaN,
      ok: true,
    },
    0,
    DEFAULT_LIMITS
  );
  assert.equal(body.admin, undefined);
  assert.equal(body.polluted, undefined);
  assert.equal(Object.hasOwn(body, 'constructor'), false);
  assert.equal(body.name, 'Майстер');
  assert.equal(body.note.length, DEFAULT_LIMITS.maxString);
  assert.equal(body.n, null);
  assert.equal(body.ok, true);
});

test('client errors hide database text and keep a short Ukrainian message', () => {
  assert.equal(
    safeClientMessage(new Error('duplicate key value violates users_pkey'), 'Помилка'),
    'Помилка'
  );
  assert.equal(
    safeClientMessage(new Error('Вкажіть коректний номер телефону'), 'Помилка'),
    'Вкажіть коректний номер телефону'
  );
});

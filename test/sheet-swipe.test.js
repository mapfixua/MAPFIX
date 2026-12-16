'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { shouldDismiss } = require('../public/js/ux-sheets.js');

test('a short drag keeps the sheet, a quarter-height drag or a flick closes it', () => {
  assert.equal(shouldDismiss(8, 400, 0), false);
  assert.equal(shouldDismiss(40, 400, 0.1), false);
  assert.equal(shouldDismiss(101, 400, 0), true);
  assert.equal(shouldDismiss(36, 400, 0.9), true);
  assert.equal(shouldDismiss(20, 400, 2), false);
});

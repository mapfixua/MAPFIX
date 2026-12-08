'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

process.env.SUPABASE_EGRESS_DAILY_BYTES = '1000';

const budget = require('../egress-budget.js');

test('daily budget counts bytes and stops reads at the ceiling', async () => {
  budget.resetForTests();
  assert.equal(await budget.allowRead(), true);
  budget.record(400);
  budget.record(500);
  const mid = budget.status();
  assert.equal(mid.bytes, 900);
  assert.equal(mid.blocked, false);
  assert.equal(mid.day, budget.kyivDay());
  budget.record(200);
  assert.equal(budget.status().blocked, true);
  assert.equal(await budget.allowRead(), false);
  budget.resetForTests();
});

test('a zero ceiling turns the guard off', async () => {
  budget.resetForTests();
  process.env.SUPABASE_EGRESS_DAILY_BYTES = '0';
  budget.record(50_000_000);
  assert.equal(await budget.allowRead(), true);
  process.env.SUPABASE_EGRESS_DAILY_BYTES = '1000';
  budget.resetForTests();
});

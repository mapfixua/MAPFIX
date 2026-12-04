'use strict';

require('./env.js');

const test = require('node:test');
const assert = require('node:assert/strict');
const { decideClaimAction } = require('../claim-flow.js');
const claims = require('../claim-requests.js');

function phonesMatch(a, b) {
  const na = String(a || '').replace(/\D/g, '');
  const nb = String(b || '').replace(/\D/g, '');
  return na.length >= 10 && na === nb;
}

const unclaimed = {
  id: 'loc-salon',
  title: 'Салон на Прорізній',
  phone: '+380631112233',
  providerId: null,
};

const user = {
  id: 'user-1',
  role: 'provider',
  phone: '+380631112233',
};

test('phone match for a logged-in user claims the card without registration', () => {
  const decided = decideClaimAction({
    location: unclaimed,
    user,
    phonesMatch,
    mode: 'self',
  });
  assert.equal(decided.action, 'claim');
  assert.equal(decided.loggedIn, true);
  assert.notEqual(decided.action, 'needs_register');
});

test('phone mismatch for a logged-in user opens a review request, not a taken-card dead end', () => {
  const decided = decideClaimAction({
    location: unclaimed,
    user: { ...user, phone: '+380679990011' },
    phonesMatch,
    mode: 'self',
  });
  assert.equal(decided.action, 'request_review');
  assert.notEqual(decided.action, 'taken');
  assert.notEqual(decided.action, 'already_owned');
  assert.doesNotMatch(JSON.stringify(decided), /забрав|вже ваш|немає вільних/i);
});

test('already-logged-in user with a matching account phone claims immediately via claim-self', () => {
  const byPhone = decideClaimAction({
    location: unclaimed,
    user,
    submittedPhone: '',
    phonesMatch,
    mode: 'self',
  });
  assert.equal(byPhone.action, 'claim');
  assert.equal(byPhone.phone, '+380631112233');
  assert.equal(byPhone.loggedIn, true);
});

test('guest with a matching typed phone is sent to registration', () => {
  const decided = decideClaimAction({
    location: unclaimed,
    user: null,
    submittedPhone: '+380631112233',
    phonesMatch,
    mode: 'by-phone',
  });
  assert.equal(decided.action, 'needs_register');
});

test('only a card already owned by someone else is reported as taken', () => {
  const taken = decideClaimAction({
    location: { ...unclaimed, providerId: 'other-user' },
    user: { ...user, phone: '+380679990011' },
    phonesMatch,
    mode: 'self',
  });
  assert.equal(taken.action, 'taken');

  const own = decideClaimAction({
    location: { ...unclaimed, providerId: user.id },
    user,
    phonesMatch,
    mode: 'self',
  });
  assert.equal(own.action, 'already_owned');
});

test('claim request flow: create pending, reuse one pending, approve transfers, reject stops', async () => {
  claims.useMemoryStore();
  const created = await claims.createClaimRequest({
    locationId: unclaimed.id,
    userId: user.id,
    userPhone: '+380679990011',
    note: 'Номер на картці належить адміністратору',
  });
  assert.equal(created.ok, true);
  assert.equal(created.request.status, 'pending_review');
  assert.equal(created.request.statusLabel, 'очікує перевірки');
  assert.equal(created.request.userPhone, '+380679990011');
  assert.match(claims.pendingReviewMessage(), /зателефонуємо на номер з картки/);

  const again = await claims.createClaimRequest({
    locationId: unclaimed.id,
    userId: user.id,
    userPhone: '+380679990011',
  });
  assert.equal(again.alreadyPending, true);
  assert.equal(again.request.id, created.request.id);

  let transferredTo = null;
  const approved = await claims.reviewClaimRequest(created.request.id, {
    status: 'approved',
    adminUserId: 'admin-1',
    adminNote: 'Підтвердив із власником по телефону з картки',
    async transfer(request) {
      transferredTo = request.userId;
      return { ok: true, claimMethod: 'manual' };
    },
  });
  assert.equal(approved.ok, true);
  assert.equal(approved.request.status, 'approved');
  assert.equal(approved.request.statusLabel, 'підтверджено');
  assert.equal(approved.request.adminNote, 'Підтвердив із власником по телефону з картки');
  assert.equal(transferredTo, user.id);
  assert.ok(approved.request.reviewedAt);

  const second = await claims.createClaimRequest({
    locationId: 'loc-other',
    userId: user.id,
    userPhone: '+380679990011',
  });
  const rejected = await claims.reviewClaimRequest(second.request.id, {
    status: 'rejected',
    adminUserId: 'admin-1',
    adminNote: 'Не підтвердив власність',
  });
  assert.equal(rejected.ok, true);
  assert.equal(rejected.request.status, 'rejected');
  assert.equal(rejected.request.statusLabel, 'відхилено');

  const listed = await claims.listClaimRequests();
  assert.equal(listed.ok, true);
  assert.equal(listed.requests.length, 2);
  assert.equal(listed.pendingCount, 0);
  const replay = await claims.reviewClaimRequest(created.request.id, { status: 'rejected' });
  assert.equal(replay.ok, false);
  assert.equal(replay.status, 409);
});

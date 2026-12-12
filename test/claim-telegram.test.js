'use strict';

require('./env.js');

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const claim = require('../claim-telegram.js');

const SECRET = 'test-claim-secret-value';
const phonesMatch = (a, b) => {
  const na = String(a || '').replace(/\D/g, '');
  const nb = String(b || '').replace(/\D/g, '');
  return na.length >= 10 && na === nb;
};

const unclaimed = {
  id: 'loc-imp-23eb9d07',
  title: 'Ремонт взуття',
  phone: '+380971112233',
  cat: 'repair',
  providerId: null,
};

const from = { id: 555001 };
const ownContact = { user_id: 555001, phone_number: '+380971112233' };
const forwardedContact = { user_id: 999888, phone_number: '+380971112233' };

test('own contact match transfers the card and never needs OTP', () => {
  const decided = claim.processTelegramContact({
    contact: ownContact,
    from,
    session: { locationId: unclaimed.id },
    location: unclaimed,
    locations: [unclaimed],
    phonesMatch,
  });
  return Promise.resolve(decided).then((result) => {
    assert.equal(result.action, 'claim');
    assert.equal(result.phone, '+380971112233');
    assert.notEqual(result.action, 'needs_otp');
    assert.notEqual(result.action, 'needs_register');
  });
});

test('forwarded contact (user_id mismatch) is rejected', async () => {
  const result = await claim.processTelegramContact({
    contact: forwardedContact,
    from,
    session: { locationId: unclaimed.id },
    location: unclaimed,
    locations: [unclaimed],
    phonesMatch,
  });
  assert.equal(result.action, 'rejected_forwarded');
  assert.match(result.message, /не пересланий контакт/i);
  const missingUserId = await claim.processTelegramContact({
    contact: { phone_number: '+380971112233' },
    from,
    session: { locationId: unclaimed.id },
    location: unclaimed,
    locations: [unclaimed],
    phonesMatch,
  });
  assert.equal(missingUserId.action, 'rejected_forwarded');
});

test('phone mismatch opens a review request', async () => {
  const result = await claim.processTelegramContact({
    contact: { user_id: from.id, phone_number: '+380679990011' },
    from,
    session: { locationId: unclaimed.id },
    location: unclaimed,
    locations: [unclaimed],
    phonesMatch,
  });
  assert.equal(result.action, 'request_review');
  assert.equal(result.reason, 'mismatch');
  assert.match(result.message, /Заявку надіслано, ми зателефонуємо на номер з картки/);
});

test('flagged shared or cross-category phone goes to review, not instant transfer', async () => {
  const samePhone = '+380971112233';
  const many = [
    unclaimed,
    { id: 'loc-2', phone: samePhone, cat: 'repair', providerId: null },
    { id: 'loc-3', phone: samePhone, cat: 'repair', providerId: null },
    { id: 'loc-4', phone: samePhone, cat: 'repair', providerId: null },
  ];
  const manyResult = await claim.processTelegramContact({
    contact: ownContact,
    from,
    session: { locationId: unclaimed.id },
    location: unclaimed,
    locations: many,
    phonesMatch,
  });
  assert.equal(manyResult.action, 'request_review');
  assert.equal(manyResult.reason, 'shared_phone');
  assert.equal(manyResult.share.risk, 'many');
  assert.notEqual(manyResult.action, 'claim');

  const unrelated = [
    unclaimed,
    { id: 'loc-beauty', phone: samePhone, cat: 'beauty', providerId: null },
  ];
  const unrelatedResult = await claim.processTelegramContact({
    contact: ownContact,
    from,
    session: { locationId: unclaimed.id },
    location: unclaimed,
    locations: unrelated,
    phonesMatch,
  });
  assert.equal(unrelatedResult.action, 'request_review');
  assert.equal(unrelatedResult.share.risk, 'unrelated');
  assert.notEqual(unrelatedResult.action, 'claim');
});

test('already claimed card is refused and nothing is marked for transfer', async () => {
  const taken = { ...unclaimed, providerId: 'someone-else' };
  const result = await claim.processTelegramContact({
    contact: ownContact,
    from,
    session: { locationId: taken.id },
    location: taken,
    locations: [taken],
    phonesMatch,
  });
  assert.equal(result.action, 'taken');
  assert.match(result.message, /вже забрав інший майстер/i);
});

test('forged or expired start tokens are refused', () => {
  const now = Date.UTC(2026, 11, 4, 12, 0, 0);
  const signed = claim.signStartToken('loc-imp-23eb9d07', { secret: SECRET, now, ttlMs: 60_000 });
  assert.equal(signed.ok, true);
  assert.ok(signed.token.startsWith('c_'));
  assert.ok(signed.token.length <= claim.START_PARAM_MAX);

  const ok = claim.verifyStartToken(signed.token, { secret: SECRET, now: now + 1_000 });
  assert.equal(ok.ok, true);
  assert.equal(ok.locationId, 'loc-imp-23eb9d07');

  const expired = claim.verifyStartToken(signed.token, { secret: SECRET, now: now + 120_000 });
  assert.equal(expired.ok, false);
  assert.equal(expired.error, 'expired');

  const forged = claim.verifyStartToken(signed.token.slice(0, -2) + 'zz', { secret: SECRET, now });
  assert.equal(forged.ok, false);
  assert.equal(forged.error, 'forged');

  const rawId = claim.verifyStartToken('loc-imp-23eb9d07', { secret: SECRET, now });
  assert.equal(rawId.ok, false);
  assert.equal(rawId.error, 'forged');

  const otherSecret = claim.verifyStartToken(signed.token, { secret: 'other-secret', now });
  assert.equal(otherSecret.ok, false);

  const login = claim.signLoginToken('user-1', { secret: SECRET, now, jti: 'abc123xyz' });
  assert.equal(login.ok, true);
  const loginOk = claim.verifyLoginToken(login.token, { secret: SECRET, now: now + 1_000 });
  assert.equal(loginOk.ok, true);
  assert.equal(loginOk.userId, 'user-1');
  const loginExpired = claim.verifyLoginToken(login.token, { secret: SECRET, now: now + claim.LOGIN_TTL_MS + 1000 });
  assert.equal(loginExpired.ok, false);
  assert.equal(loginExpired.error, 'expired');
});

test('start tokens still verify when the signature contains an underscore', () => {
  const now = Date.UTC(2026, 11, 4, 12, 0, 0);
  let sawUnderscore = false;
  for (let i = 0; i < 80; i += 1) {
    const secret = `secret-${i}`;
    const signed = claim.signStartToken('loc-imp-23eb9d07', { secret, now, ttlMs: 60_000 });
    assert.equal(signed.ok, true);
    if (signed.token.slice(-12).includes('_')) sawUnderscore = true;
    const ok = claim.verifyStartToken(signed.token, { secret, now: now + 1000 });
    assert.equal(ok.ok, true);
    assert.equal(ok.locationId, 'loc-imp-23eb9d07');
  }
  assert.equal(sawUnderscore, true);
});

test('extractClaimStartToken reads /start payload and rate limiter trips', () => {
  const signed = claim.signStartToken('loc-x', { secret: SECRET });
  assert.equal(claim.extractClaimStartToken(signed.token), signed.token);
  assert.equal(claim.extractClaimStartToken(`/start ${signed.token}`), signed.token);
  assert.equal(claim.extractClaimStartToken('/start@Mapfix_auth_bot ' + signed.token), signed.token);
  assert.equal(claim.extractClaimStartToken('/start link_abc'), null);
  assert.equal(claim.extractClaimStartToken('/start'), null);

  const limiter = claim.createRateLimiter({ limit: 2, windowMs: 60_000 });
  assert.equal(limiter.allow('u1', { now: 1000 }), true);
  assert.equal(limiter.allow('u1', { now: 2000 }), true);
  assert.equal(limiter.allow('u1', { now: 3000 }), false);
  assert.equal(limiter.allow('u2', { now: 3000 }), true);
});

test('invite block includes the Telegram claim option', () => {
  const invite = require('../claim-invite.js');
  const html = invite.claimInviteBlockHtml(
    { id: 'loc-imp-23eb9d07', providerId: null },
    invite.buildClaimInvite({ claimed: false, views: 12, calls: 0 })
  );
  assert.match(html, /Забрати картку/);
  assert.doesNotMatch(html, /Забрати картку бізнесу/);
  assert.match(html, /Забрати через Telegram/);
  assert.match(html, /data-claim-tg="1"/);
  assert.match(html, /<a [^>]*href="\/api\/locations\/loc-imp-23eb9d07\/claim-telegram"/);
  assert.doesNotMatch(html, /method="post"/);
  assert.doesNotMatch(html, /target="_blank"/);
  assert.doesNotMatch(html, /start=loc-imp-23eb9d07(?:&|"|')/);
  assert.equal(claim.shouldRedirectClaimTelegram({ accept: 'text/html' }), true);
  assert.equal(claim.shouldRedirectClaimTelegram({ accept: '*/*' }), true);
  assert.equal(claim.shouldRedirectClaimTelegram({ accept: 'application/json' }), false);
  assert.equal(claim.shouldRedirectClaimTelegram({ accept: 'application/json', redirect: '1' }), true);
});

test('bot start with a valid token asks for the contact keyboard', async () => {
  const apply = require('../claim-telegram-apply.js');
  const events = [];
  const loc = { ...unclaimed };
  claim.attachRuntime({
    secret: SECRET,
    async getLocation() {
      return loc;
    },
    async logFunnel(type, locationId) {
      events.push({ type, locationId });
    },
  });
  apply.startLimiter.reset();
  const signed = claim.signStartToken(unclaimed.id, { secret: SECRET });
  const replies = [];
  const ctx = {
    startPayload: signed.token,
    from: from,
    chat: { type: 'private' },
    message: { text: `/start ${signed.token}` },
    async reply(text, extra) {
      replies.push({ text, extra });
    },
  };
  assert.equal(await apply.handleBotStart(ctx), true);
  assert.match(replies[0].text, /поділіться своїм номером/i);
  assert.equal(replies[0].extra.reply_markup.keyboard[0][0].request_contact, true);
  assert.equal(replies[0].extra.reply_markup.keyboard[0][0].text, 'Поділитися номером');
  assert.deepEqual(events, [{ type: 'claim_tg_start', locationId: unclaimed.id }]);
  const session = await apply.loadClaimSession(from.id);
  assert.equal(session.locationId, unclaimed.id);
});

test('bot start with a forged or expired token is refused', async () => {
  const apply = require('../claim-telegram-apply.js');
  claim.attachRuntime({ secret: SECRET, async getLocation() { return unclaimed; } });
  apply.startLimiter.reset();
  const replies = [];
  const ctx = {
    startPayload: 'c_forged_token_value',
    from: { id: 777001 },
    chat: { type: 'private' },
    async reply(text) { replies.push(text); },
  };
  assert.equal(await apply.handleBotStart(ctx), true);
  assert.match(replies[0], /прострочене або недійсне/i);

  replies.length = 0;
  const expired = claim.signStartToken(unclaimed.id, {
    secret: SECRET,
    now: Date.now() - claim.START_TTL_MS - 1000,
    ttlMs: 1000,
  });
  const ctx2 = {
    startPayload: expired.token,
    from: { id: 777002 },
    chat: { type: 'private' },
    async reply(text) { replies.push(text); },
  };
  assert.equal(await apply.handleBotStart(ctx2), true);
  assert.match(replies[0], /прострочене або недійсне/i);
  assert.equal(await apply.handleBotStart({ startPayload: 'link_abc', from: { id: 1 } }), false);
});

test('bot contact match transfers immediately with telegram_contact method', async () => {
  const apply = require('../claim-telegram-apply.js');
  const transfers = [];
  const events = [];
  apply.memorySessions.set(from.id, { locationId: unclaimed.id, expiresAt: new Date(Date.now() + 60_000).toISOString() });
  claim.attachRuntime({
    secret: SECRET,
    phonesMatch,
    async getLocation() { return { ...unclaimed }; },
    async getLocations() { return [{ ...unclaimed }]; },
    async findOrCreateProviderForTelegramPhone() {
      return { user: { id: 'user-42', role: 'provider', phone: '+380971112233', login: 'tg555001' }, created: true };
    },
    async transferCardToUser(locationId, userId, opts) {
      transfers.push({ locationId, userId, opts });
      return { ok: true, location: { ...unclaimed, providerId: userId, claimMethod: opts.claimMethod } };
    },
    async logFunnel(type, locationId) { events.push(type); },
    getPublicBaseUrl() { return 'https://www.mapfix.com.ua'; },
  });
  apply.contactLimiter.reset();
  const replies = [];
  const ctx = {
    from,
    chat: { type: 'private' },
    message: { contact: ownContact },
    async reply(text, extra) { replies.push({ text, extra }); },
  };
  assert.equal(await apply.handleBotContact(ctx), true);
  assert.equal(transfers.length, 1);
  assert.equal(transfers[0].userId, 'user-42');
  assert.equal(transfers[0].opts.claimMethod, 'telegram_contact');
  assert.ok(events.includes('claim_tg_contact'));
  assert.ok(events.includes('claim_success'));
  assert.match(replies[0].text, /Картку забрано/);
  assert.match(replies[0].text, /\/p\/loc-imp-23eb9d07/);
  assert.equal(replies[0].extra.reply_markup.remove_keyboard, true);
  assert.equal(await apply.loadClaimSession(from.id), null);
});

test('bot rejects a forwarded contact and does not transfer', async () => {
  const apply = require('../claim-telegram-apply.js');
  const transfers = [];
  apply.memorySessions.set(from.id, { locationId: unclaimed.id, expiresAt: new Date(Date.now() + 60_000).toISOString() });
  claim.attachRuntime({
    secret: SECRET,
    phonesMatch,
    async getLocation() { return { ...unclaimed }; },
    async getLocations() { return [{ ...unclaimed }]; },
    async transferCardToUser() { transfers.push(1); return { ok: true }; },
    async findOrCreateProviderForTelegramPhone() { throw new Error('should not create'); },
  });
  apply.contactLimiter.reset();
  const replies = [];
  const ctx = {
    from,
    chat: { type: 'private' },
    message: { contact: forwardedContact },
    async reply(text, extra) { replies.push({ text, extra }); },
  };
  assert.equal(await apply.handleBotContact(ctx), true);
  assert.equal(transfers.length, 0);
  assert.match(replies[0].text, /не пересланий контакт/i);
});

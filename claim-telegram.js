'use strict';

/**
 * Claim a card by sharing your own phone in Mapfix_auth_bot.
 * Start tokens are short-lived HMACs (no raw location id in the deep link).
 * Contact is accepted only when message.contact.user_id === message.from.id.
 */

const crypto = require('crypto');
const { assessPhoneShare, phoneShareNote } = require('./claim-flow.js');
const { normalizePhone } = require('./phone-normalize.js');

const START_PREFIX = 'c_';
const LOGIN_PREFIX = 'u_';
const START_TTL_MS = 30 * 60 * 1000;
const LOGIN_TTL_MS = 15 * 60 * 1000;
const SIG_LEN = 12;
const START_PARAM_MAX = 64;
const CONTACT_RATE_LIMIT = 5;
const CONTACT_RATE_WINDOW_MS = 10 * 60 * 1000;
const START_RATE_LIMIT = 8;
const START_RATE_WINDOW_MS = 10 * 60 * 1000;

const MESSAGES = {
  askContact:
    'Щоб забрати картку, поділіться своїм номером Telegram. Натисніть кнопку нижче. Пересланий контакт іншої людини не підійде.',
  shareButton: 'Поділитися номером',
  success:
    'Картку забрано. Відкрийте її на MapFix або увійдіть у кабінет за одноразовим посиланням (діє 15 хвилин).',
  successNoLogin:
    'Картку забрано. Відкрийте картку на MapFix і увійдіть через Telegram з цим номером.',
  pendingReview: 'Заявку надіслано, ми зателефонуємо на номер з картки.',
  taken: 'Цю картку вже забрав інший майстер. Нічого не змінено.',
  alreadyOwned: 'Ця картка вже ваша.',
  forwarded:
    'Потрібен саме ваш номер Telegram, не пересланий контакт іншої людини.',
  badToken:
    'Посилання прострочене або недійсне. Відкрийте картку на MapFix і натисніть «Забрати через Telegram» ще раз.',
  notFound: 'Картку не знайдено. Відкрийте її ще раз на MapFix.',
  rateLimit: 'Забагато спроб. Зачекайте кілька хвилин і спробуйте знову.',
  noSession:
    'Спочатку відкрийте посилання «Забрати через Telegram» з картки на MapFix.',
  invalidPhone: 'Не вдалося розпізнати номер. Спробуйте ще раз.',
  admin: 'Адмін не забирає точки з карти. Призначте власника в адмінці.',
  error: 'Сталася помилка. Спробуйте ще раз за посиланням з картки.',
};

function claimSecret(explicit) {
  const raw = String(
    explicit ||
      process.env.TELEGRAM_CLAIM_SECRET ||
      process.env.JWT_SECRET ||
      process.env.SESSION_SECRET ||
      ''
  ).trim();
  return raw;
}

function b64url(buf) {
  return Buffer.from(buf)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function hmacSign(secret, message) {
  return b64url(crypto.createHmac('sha256', `tg-claim:${secret}`).update(message).digest()).slice(
    0,
    SIG_LEN
  );
}

function safeEqual(a, b) {
  const left = String(a || '');
  const right = String(b || '');
  if (!left || left.length !== right.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(left, 'utf8'), Buffer.from(right, 'utf8'));
  } catch {
    return false;
  }
}

function sanitizeId(value) {
  return String(value || '').trim().replace(/[^A-Za-z0-9_-]/g, '');
}

function signStartToken(locationId, { secret, now = Date.now(), ttlMs = START_TTL_MS } = {}) {
  const loc = sanitizeId(locationId);
  const key = claimSecret(secret);
  if (!loc || !key) return { ok: false, error: 'invalid' };
  const exp36 = Math.floor((now + ttlMs) / 1000).toString(36);
  const msg = `v1:${loc}:${exp36}`;
  const token = `${START_PREFIX}${loc}_${exp36}_${hmacSign(key, msg)}`;
  if (token.length > START_PARAM_MAX) return { ok: false, error: 'too_long', token };
  return { ok: true, token, expiresAt: new Date(now + ttlMs).toISOString(), locationId: loc };
}

function peelSignature(body) {
  // The signature is base64url, so it can itself contain "_". Take a fixed
  // length from the end instead of splitting on the last underscore.
  if (!body || body.length < SIG_LEN + 2) return null;
  if (body.charAt(body.length - SIG_LEN - 1) !== '_') return null;
  return {
    sig: body.slice(-SIG_LEN),
    rest: body.slice(0, -(SIG_LEN + 1)),
  };
}

function verifyStartToken(rawToken, { secret, now = Date.now() } = {}) {
  const token = String(rawToken || '').trim();
  const key = claimSecret(secret);
  if (!key) return { ok: false, error: 'forged' };
  if (!token.startsWith(START_PREFIX)) return { ok: false, error: 'forged' };
  const peeled = peelSignature(token.slice(START_PREFIX.length));
  if (!peeled) return { ok: false, error: 'forged' };
  const { sig, rest } = peeled;
  const expCut = rest.lastIndexOf('_');
  if (expCut <= 0) return { ok: false, error: 'forged' };
  const loc = sanitizeId(rest.slice(0, expCut));
  const exp36 = rest.slice(expCut + 1);
  if (!loc || !/^[0-9a-z]+$/.test(exp36) || !sig) return { ok: false, error: 'forged' };
  const expected = hmacSign(key, `v1:${loc}:${exp36}`);
  if (!safeEqual(sig, expected)) return { ok: false, error: 'forged' };
  const expMs = parseInt(exp36, 36) * 1000;
  if (!Number.isFinite(expMs)) return { ok: false, error: 'forged' };
  if (expMs < now) return { ok: false, error: 'expired' };
  return { ok: true, locationId: loc, expiresAt: new Date(expMs).toISOString() };
}

function signLoginToken(userId, { secret, now = Date.now(), ttlMs = LOGIN_TTL_MS, jti } = {}) {
  const uid = sanitizeId(userId);
  const key = claimSecret(secret);
  const nonce = sanitizeId(jti) || crypto.randomBytes(6).toString('hex');
  if (!uid || !key) return { ok: false, error: 'invalid' };
  const exp36 = Math.floor((now + ttlMs) / 1000).toString(36);
  const msg = `login:v1:${uid}:${exp36}:${nonce}`;
  const token = `${LOGIN_PREFIX}${uid}_${exp36}_${nonce}_${hmacSign(key, msg)}`;
  return {
    ok: true,
    token,
    jti: nonce,
    expiresAt: new Date(now + ttlMs).toISOString(),
    userId: uid,
  };
}

function verifyLoginToken(rawToken, { secret, now = Date.now() } = {}) {
  const token = String(rawToken || '').trim();
  const key = claimSecret(secret);
  if (!key || !token.startsWith(LOGIN_PREFIX)) return { ok: false, error: 'forged' };
  const peeled = peelSignature(token.slice(LOGIN_PREFIX.length));
  if (!peeled) return { ok: false, error: 'forged' };
  const { sig, rest } = peeled;
  const nonceCut = rest.lastIndexOf('_');
  if (nonceCut <= 0) return { ok: false, error: 'forged' };
  const nonce = rest.slice(nonceCut + 1);
  const head = rest.slice(0, nonceCut);
  const expCut = head.lastIndexOf('_');
  if (expCut <= 0) return { ok: false, error: 'forged' };
  const exp36 = head.slice(expCut + 1);
  const uid = sanitizeId(head.slice(0, expCut));
  if (!uid || !exp36 || !nonce || !sig) return { ok: false, error: 'forged' };
  const expected = hmacSign(key, `login:v1:${uid}:${exp36}:${nonce}`);
  if (!safeEqual(sig, expected)) return { ok: false, error: 'forged' };
  const expMs = parseInt(exp36, 36) * 1000;
  if (!Number.isFinite(expMs) || expMs < now) {
    return { ok: false, error: expMs < now ? 'expired' : 'forged' };
  }
  return { ok: true, userId: uid, jti: nonce, expiresAt: new Date(expMs).toISOString() };
}

function extractClaimStartToken(textOrPayload) {
  const raw = String(textOrPayload || '').trim();
  if (!raw) return null;
  if (raw.startsWith(START_PREFIX)) return raw;
  const fromPayload = raw.startsWith('/start') ? '' : raw;
  if (fromPayload.startsWith(START_PREFIX)) return fromPayload;
  const startMatch = raw.match(/^\/start(?:@\w+)?\s+(c_.+)$/i);
  if (startMatch) return startMatch[1].trim();
  return null;
}

function buildBotStartUrl(token, username) {
  const clean = String(username || process.env.TELEGRAM_BOT_USERNAME || '').replace(/^@/, '');
  const start = encodeURIComponent(String(token || ''));
  if (!clean) return `https://t.me/Mapfix_auth_bot?start=${start}`;
  return `https://t.me/${clean}?start=${start}`;
}

function claimTelegramFormAction(locationId) {
  const id = String(locationId || '').trim();
  return id ? `/api/locations/${encodeURIComponent(id)}/claim-telegram` : '';
}

/**
 * Browser navigations (Accept: text/html, or any non-JSON client) must 302
 * to t.me. A JSON client can still ask for the URL in the body.
 * Top-level GET navigation is what Chromium allows under form-action 'self'.
 */
function shouldRedirectClaimTelegram({ accept, redirect } = {}) {
  const acceptText = String(accept || '');
  if (acceptText.includes('text/html')) return true;
  if (String(redirect || '') === '1') return true;
  if (!acceptText.includes('application/json')) return true;
  return false;
}

function isOwnContact(contact, from) {
  const contactUserId = Number(contact?.user_id);
  const fromId = Number(from?.id);
  if (!Number.isFinite(contactUserId) || !Number.isFinite(fromId)) return false;
  return contactUserId === fromId;
}

function contactKeyboard() {
  return {
    keyboard: [[{ text: MESSAGES.shareButton, request_contact: true }]],
    one_time_keyboard: true,
    resize_keyboard: true,
  };
}

function removeKeyboard() {
  return { remove_keyboard: true };
}

function createRateLimiter({ limit, windowMs } = {}) {
  const hits = new Map();
  function allow(key, { now = Date.now() } = {}) {
    const id = String(key || '').trim();
    if (!id) return false;
    const window = Number(windowMs) > 0 ? Number(windowMs) : CONTACT_RATE_WINDOW_MS;
    const max = Number(limit) > 0 ? Number(limit) : CONTACT_RATE_LIMIT;
    const cutoff = now - window;
    const prev = (hits.get(id) || []).filter((t) => t > cutoff);
    if (prev.length >= max) {
      hits.set(id, prev);
      return false;
    }
    prev.push(now);
    hits.set(id, prev);
    return true;
  }
  function reset() {
    hits.clear();
  }
  return { allow, reset, hits };
}

/**
 * Pure decision after a verified own-contact phone is in hand.
 * Contact ownership must already have been checked.
 */
function decideTelegramContactClaim({
  location,
  phone,
  locations,
  phonesMatch,
  user = null,
} = {}) {
  if (!location || location.deletedAt) {
    return { action: 'not_found', message: MESSAGES.notFound };
  }
  const match = typeof phonesMatch === 'function' ? phonesMatch : () => false;
  const normalized = normalizePhone(phone);
  if (user && location.providerId && location.providerId === user.id) {
    return { action: 'already_owned', message: MESSAGES.alreadyOwned, phone: normalized, user };
  }
  if (location.providerId && (!user || location.providerId !== user.id)) {
    return { action: 'taken', message: MESSAGES.taken };
  }
  if (user?.role === 'admin') {
    return { action: 'admin', message: MESSAGES.admin };
  }
  if (!normalized || normalized.replace(/\D/g, '').length < 10) {
    return { action: 'invalid_phone', message: MESSAGES.invalidPhone };
  }
  const share = assessPhoneShare(locations, normalized, match);
  const phonesOk = match(normalized, location.phone);
  if (!phonesOk || share.needsReview) {
    return {
      action: 'request_review',
      phone: normalized,
      reason: !phonesOk ? 'mismatch' : 'shared_phone',
      share,
      note: !phonesOk
        ? 'Телефон з Telegram не збігається з номером на картці.'
        : phoneShareNote(share),
      message: MESSAGES.pendingReview,
    };
  }
  return { action: 'claim', phone: normalized, share };
}

async function processTelegramContact({
  contact,
  from,
  session,
  location,
  locations,
  phonesMatch,
  user,
} = {}) {
  if (!isOwnContact(contact, from)) {
    return { action: 'rejected_forwarded', message: MESSAGES.forwarded };
  }
  if (!session || !session.locationId) {
    return { action: 'no_session', message: MESSAGES.noSession };
  }
  const phone = normalizePhone(contact.phone_number || contact.phone);
  return decideTelegramContactClaim({
    location,
    phone,
    locations,
    phonesMatch,
    user,
  });
}

let runtime = null;

function attachRuntime(deps) {
  runtime = deps || null;
}

function getRuntime() {
  return runtime;
}

module.exports = {
  START_PREFIX,
  LOGIN_PREFIX,
  START_TTL_MS,
  LOGIN_TTL_MS,
  START_PARAM_MAX,
  CONTACT_RATE_LIMIT,
  CONTACT_RATE_WINDOW_MS,
  START_RATE_LIMIT,
  START_RATE_WINDOW_MS,
  MESSAGES,
  claimSecret,
  signStartToken,
  verifyStartToken,
  signLoginToken,
  verifyLoginToken,
  extractClaimStartToken,
  buildBotStartUrl,
  claimTelegramFormAction,
  shouldRedirectClaimTelegram,
  isOwnContact,
  contactKeyboard,
  removeKeyboard,
  createRateLimiter,
  decideTelegramContactClaim,
  processTelegramContact,
  attachRuntime,
  getRuntime,
  normalizePhone,
};

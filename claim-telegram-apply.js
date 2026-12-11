'use strict';

/**
 * Side-effectful Telegram claim helpers: sessions, user ensure, login tokens.
 * Missing tables are tolerated so tests and pre-migration deploys still load.
 */

const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { supabaseClient, USERS_TABLE, toUserRow, mapUserRow } = require('./supabaseClient.js');
const { trySetUserTelegramId, findLinkedUserIdByTelegramId } = require('./telegram-auth.js');
const { findUserByPhone } = require('./otp-auth.js');
const {
  START_TTL_MS,
  LOGIN_TTL_MS,
  MESSAGES,
  signLoginToken,
  verifyLoginToken,
  claimSecret,
} = require('./claim-telegram.js');

const SESSIONS_TABLE = 'telegram_claim_sessions';
const LOGIN_TOKENS_TABLE = 'telegram_claim_login_tokens';
const memorySessions = new Map();
const memoryLoginUsed = new Set();
const missingTables = new Set();

function isMissingTable(error, table) {
  const msg = String(error?.message || error?.code || '');
  return (
    error?.code === '42P01' ||
    /does not exist|schema cache/i.test(msg) ||
    (table && msg.includes(table))
  );
}

function rememberMissing(table, error) {
  if (isMissingTable(error, table)) {
    missingTables.add(table);
    return true;
  }
  return false;
}

function canUseTable(table) {
  if (missingTables.has(table)) return false;
  const url = String(process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
  if (!url || /example\.supabase\.co/i.test(url)) {
    missingTables.add(table);
    return false;
  }
  return true;
}

async function saveClaimSession(telegramId, locationId, expiresAt) {
  const tid = Number(telegramId);
  const loc = String(locationId || '').trim();
  if (!Number.isFinite(tid) || !loc) return { ok: false };
  const exp = expiresAt || new Date(Date.now() + START_TTL_MS).toISOString();
  memorySessions.set(tid, { locationId: loc, expiresAt: exp });
  if (!canUseTable(SESSIONS_TABLE)) return { ok: true, stored: 'memory' };
  const row = {
    telegram_id: tid,
    location_id: loc,
    expires_at: exp,
    updated_at: new Date().toISOString(),
  };
  const { error } = await supabaseClient
    .from(SESSIONS_TABLE)
    .upsert(row, { onConflict: 'telegram_id' });
  if (error) {
    if (rememberMissing(SESSIONS_TABLE, error)) return { ok: true, stored: 'memory' };
    console.warn('[claim-telegram] save session', error.message);
    return { ok: true, stored: 'memory' };
  }
  return { ok: true, stored: 'db' };
}

async function loadClaimSession(telegramId, { now = Date.now() } = {}) {
  const tid = Number(telegramId);
  if (!Number.isFinite(tid)) return null;
  const fresh = (row) => {
    if (!row?.locationId) return null;
    if (row.expiresAt && new Date(row.expiresAt).getTime() < now) return null;
    return row;
  };
  if (canUseTable(SESSIONS_TABLE)) {
    const { data, error } = await supabaseClient
      .from(SESSIONS_TABLE)
      .select('location_id, expires_at')
      .eq('telegram_id', tid)
      .maybeSingle();
    if (error) rememberMissing(SESSIONS_TABLE, error);
    else if (data) {
      const row = fresh({ locationId: data.location_id, expiresAt: data.expires_at });
      if (row) return row;
    }
  }
  return fresh(memorySessions.get(tid) || null);
}

async function clearClaimSession(telegramId) {
  const tid = Number(telegramId);
  memorySessions.delete(tid);
  if (!Number.isFinite(tid) || !canUseTable(SESSIONS_TABLE)) return;
  const { error } = await supabaseClient.from(SESSIONS_TABLE).delete().eq('telegram_id', tid);
  if (error) rememberMissing(SESSIONS_TABLE, error);
}

async function persistLoginJti(jti, userId, expiresAt) {
  const id = String(jti || '').trim();
  if (!id) return;
  if (!canUseTable(LOGIN_TOKENS_TABLE)) return;
  const { error } = await supabaseClient.from(LOGIN_TOKENS_TABLE).insert({
    jti: id,
    user_id: userId,
    expires_at: expiresAt,
  });
  if (error) rememberMissing(LOGIN_TOKENS_TABLE, error);
}

async function consumeLoginJti(jti) {
  const id = String(jti || '').trim();
  if (!id) return { ok: false, error: 'forged' };
  if (memoryLoginUsed.has(id)) return { ok: false, error: 'used' };
  if (canUseTable(LOGIN_TOKENS_TABLE)) {
    const { data, error } = await supabaseClient
      .from(LOGIN_TOKENS_TABLE)
      .select('jti, used_at, expires_at, user_id')
      .eq('jti', id)
      .maybeSingle();
    if (error) rememberMissing(LOGIN_TOKENS_TABLE, error);
    else if (data) {
      if (data.used_at) return { ok: false, error: 'used' };
      const { error: updError } = await supabaseClient
        .from(LOGIN_TOKENS_TABLE)
        .update({ used_at: new Date().toISOString() })
        .eq('jti', id)
        .is('used_at', null);
      if (updError) {
        console.warn('[claim-telegram] consume login', updError.message);
        return { ok: false, error: 'db_error' };
      }
      memoryLoginUsed.add(id);
      return { ok: true };
    }
  }
  memoryLoginUsed.add(id);
  return { ok: true, stored: 'memory' };
}

async function issueClaimLoginToken(userId, { secret } = {}) {
  const signed = signLoginToken(userId, { secret: claimSecret(secret) });
  if (!signed.ok) return signed;
  await persistLoginJti(signed.jti, signed.userId, signed.expiresAt);
  return signed;
}

async function consumeClaimLoginToken(rawToken, { secret, now } = {}) {
  const verified = verifyLoginToken(rawToken, { secret: claimSecret(secret), now });
  if (!verified.ok) return verified;
  const used = await consumeLoginJti(verified.jti);
  if (!used.ok) return used;
  return { ok: true, userId: verified.userId };
}

function loginFromTelegramId(telegramId) {
  const id = String(telegramId || '').replace(/\D/g, '') || 'user';
  return (`tg${id}`).slice(0, 32);
}

async function loginExists(login) {
  const { data, error } = await supabaseClient
    .from(USERS_TABLE)
    .select('id')
    .eq('login', login)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return Boolean(data?.id);
}

async function uniqueTelegramLogin(telegramId) {
  const base = loginFromTelegramId(telegramId);
  if (!(await loginExists(base))) return base;
  for (let i = 0; i < 6; i += 1) {
    const candidate = `${base.slice(0, 27)}_${crypto.randomBytes(2).toString('hex')}`.slice(0, 32);
    if (!(await loginExists(candidate))) return candidate;
  }
  throw new Error('login_collision');
}

async function findUserById(userId) {
  const { data, error } = await supabaseClient
    .from(USERS_TABLE)
    .select('*')
    .eq('id', userId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return mapUserRow(data);
}

/**
 * Reuse the account that already has this verified phone, or create a provider.
 * Does not steal a telegram_id already bound to a different account.
 */
async function findOrCreateProviderForTelegramPhone({ phone, telegramId, companyName }) {
  const existing = await findUserByPhone(phone);
  let user = existing;
  if (!user) {
    const passwordHash = await bcrypt.hash(crypto.randomBytes(24).toString('hex'), 10);
    const created = {
      id: crypto.randomUUID(),
      login: await uniqueTelegramLogin(telegramId),
      passwordHash,
      role: 'provider',
      phone,
    };
    const { error } = await supabaseClient.from(USERS_TABLE).insert(toUserRow(created));
    if (error) {
      if (error.code === '23505' && String(error.message).includes('phone')) {
        user = await findUserByPhone(phone);
      }
      if (!user) throw new Error(error.message);
    } else {
      user = created;
    }
  }
  if (user && user.role !== 'provider' && user.role !== 'admin') {
    const { error } = await supabaseClient
      .from(USERS_TABLE)
      .update({ role: 'provider' })
      .eq('id', user.id);
    if (!error) user = { ...user, role: 'provider' };
  }
  const linked = user?.telegramId ? Number(user.telegramId) : null;
  const chatId = Number(telegramId);
  if (Number.isFinite(chatId) && linked !== chatId) {
    const owner = await findLinkedUserIdByTelegramId(chatId);
    if (!owner || owner === user.id) {
      await trySetUserTelegramId(user.id, chatId, new Date().toISOString());
      user = { ...user, telegramId: chatId };
    }
  }
  return { user, created: !existing };
}

function publicBaseUrl() {
  if (process.env.PUBLIC_BASE_URL) {
    return String(process.env.PUBLIC_BASE_URL).replace(/\/$/, '');
  }
  if (process.env.VERCEL_URL) {
    return `https://${String(process.env.VERCEL_URL).replace(/^https?:\/\//, '')}`;
  }
  return 'https://www.mapfix.com.ua';
}

function cardUrl(locationId, base) {
  const root = String(base || publicBaseUrl()).replace(/\/$/, '');
  return `${root}/p/${encodeURIComponent(locationId)}`;
}

function loginUrl(token, base, next = '/admin') {
  const root = String(base || publicBaseUrl()).replace(/\/$/, '');
  const params = new URLSearchParams({ t: token, next });
  return `${root}/api/auth/claim-login?${params.toString()}`;
}

function formatSuccessMessage({ locationId, title, loginToken, base }) {
  const root = String(base || publicBaseUrl()).replace(/\/$/, '');
  const lines = ['✅ Картку забрано.', ''];
  if (title) lines.push(`«${title}»`);
  lines.push(`Картка: ${cardUrl(locationId, root)}`);
  if (loginToken) {
    lines.push(
      `Кабінет (одноразове посилання, 15 хв): ${loginUrl(
        loginToken,
        root,
        '/admin?shareLoc=' + encodeURIComponent(locationId)
      )}`
    );
    lines.push('', MESSAGES.success);
  } else {
    lines.push(`Вхід: ${root}/login.html`);
    lines.push('', MESSAGES.successNoLogin);
  }
  return lines.filter(Boolean).join('\n');
}

module.exports = {
  SESSIONS_TABLE,
  LOGIN_TOKENS_TABLE,
  LOGIN_TTL_MS,
  saveClaimSession,
  loadClaimSession,
  clearClaimSession,
  issueClaimLoginToken,
  consumeClaimLoginToken,
  findOrCreateProviderForTelegramPhone,
  findUserById,
  publicBaseUrl,
  cardUrl,
  loginUrl,
  formatSuccessMessage,
  memorySessions,
  memoryLoginUsed,
};

const {
  verifyStartToken,
  extractClaimStartToken,
  processTelegramContact,
  contactKeyboard,
  removeKeyboard,
  createRateLimiter,
  getRuntime,
  START_RATE_LIMIT,
  START_RATE_WINDOW_MS,
  CONTACT_RATE_LIMIT,
  CONTACT_RATE_WINDOW_MS,
  claimSecret: moduleClaimSecret,
} = require('./claim-telegram.js');

const startLimiter = createRateLimiter({
  limit: START_RATE_LIMIT,
  windowMs: START_RATE_WINDOW_MS,
});
const contactLimiter = createRateLimiter({
  limit: CONTACT_RATE_LIMIT,
  windowMs: CONTACT_RATE_WINDOW_MS,
});

async function replyWithKeyboardRemoved(ctx, text) {
  await ctx.reply(text, { reply_markup: removeKeyboard() });
}

async function handleBotStart(ctx) {
  const token = extractClaimStartToken(ctx.startPayload || ctx.message?.text || '');
  if (!token) return false;
  const runtime = getRuntime();
  const secret = runtime?.secret || moduleClaimSecret();
  const telegramId = ctx.from?.id;
  if (!startLimiter.allow(`start:${telegramId}`)) {
    await ctx.reply(MESSAGES.rateLimit);
    return true;
  }
  const verified = verifyStartToken(token, { secret });
  if (!verified.ok) {
    await ctx.reply(MESSAGES.badToken);
    return true;
  }
  if (!runtime?.getLocation) {
    await ctx.reply(MESSAGES.error);
    return true;
  }
  const loc = await runtime.getLocation(verified.locationId);
  if (!loc || loc.deletedAt) {
    await ctx.reply(MESSAGES.notFound);
    return true;
  }
  if (loc.providerId) {
    await replyWithKeyboardRemoved(ctx, MESSAGES.taken);
    return true;
  }
  await saveClaimSession(telegramId, verified.locationId, verified.expiresAt);
  if (runtime.logFunnel) {
    await runtime.logFunnel('claim_tg_start', verified.locationId, { id: `tg:${telegramId}` });
  }
  await ctx.reply(MESSAGES.askContact, { reply_markup: contactKeyboard() });
  return true;
}

async function handleBotContact(ctx) {
  const contact = ctx.message?.contact;
  const from = ctx.from;
  if (!contact || !from) return false;
  const chatType = ctx.chat?.type;
  if (chatType && chatType !== 'private') return false;

  const telegramId = from.id;
  if (!contactLimiter.allow(`contact:${telegramId}`)) {
    await replyWithKeyboardRemoved(ctx, MESSAGES.rateLimit);
    return true;
  }

  const runtime = getRuntime();
  const session = await loadClaimSession(telegramId);
  if (!session) {
    await replyWithKeyboardRemoved(ctx, MESSAGES.noSession);
    return true;
  }
  if (!runtime?.getLocation || !runtime?.getLocations) {
    await replyWithKeyboardRemoved(ctx, MESSAGES.error);
    return true;
  }

  const loc = await runtime.getLocation(session.locationId);
  const locations = await runtime.getLocations();
  if (runtime.logFunnel) {
    await runtime.logFunnel('claim_tg_contact', session.locationId, { id: `tg:${telegramId}` });
  }

  const decided = await processTelegramContact({
    contact,
    from,
    session,
    location: loc,
    locations,
    phonesMatch: runtime.phonesMatch,
  });

  if (decided.action === 'rejected_forwarded') {
    await replyWithKeyboardRemoved(ctx, decided.message);
    return true;
  }
  if (decided.action === 'no_session' || decided.action === 'not_found' || decided.action === 'invalid_phone') {
    await replyWithKeyboardRemoved(ctx, decided.message);
    return true;
  }
  if (decided.action === 'taken') {
    await clearClaimSession(telegramId);
    await replyWithKeyboardRemoved(ctx, decided.message);
    return true;
  }

  let ensured;
  try {
    const ensureUser =
      runtime.findOrCreateProviderForTelegramPhone || findOrCreateProviderForTelegramPhone;
    ensured = await ensureUser({
      phone: decided.phone,
      telegramId,
      companyName: loc?.title || 'Майстер',
    });
  } catch (err) {
    console.error('[claim-telegram] ensure user', err.message);
    await replyWithKeyboardRemoved(ctx, MESSAGES.error);
    return true;
  }
  const user = ensured.user;
  if (runtime.promoteClientToProvider && user.role === 'client') {
    try {
      await runtime.promoteClientToProvider(user, { companyName: loc?.title || 'Майстер', phone: decided.phone });
    } catch (err) {
      console.warn('[claim-telegram] promote', err.message);
    }
  }
  if (runtime.upsertProviderProfile && user.role !== 'admin') {
    try {
      await runtime.upsertProviderProfile(user.id, {
        companyName: loc?.title || 'Майстер',
        phone: decided.phone,
        serviceCategories: loc?.cat ? [loc.cat] : [],
        serviceSubcategories: [],
        customSubcategories: [],
        createdAt: new Date().toISOString(),
      });
    } catch (err) {
      console.warn('[claim-telegram] profile', err.message);
    }
  }

  if (decided.action === 'admin' || user.role === 'admin') {
    await clearClaimSession(telegramId);
    await replyWithKeyboardRemoved(ctx, MESSAGES.admin);
    return true;
  }

  if (decided.action === 'already_owned' || (loc && loc.providerId === user.id)) {
    await clearClaimSession(telegramId);
    const base = runtime.getPublicBaseUrl ? runtime.getPublicBaseUrl() : publicBaseUrl();
    await replyWithKeyboardRemoved(
      ctx,
      `${MESSAGES.alreadyOwned}\n${cardUrl(session.locationId, base)}`
    );
    return true;
  }

  if (decided.action === 'request_review') {
    if (runtime.openClaimReviewRequest) {
      await runtime.openClaimReviewRequest({
        loc,
        user,
        userPhone: decided.phone,
        note: decided.note,
      });
    }
    if (runtime.logFunnel) await runtime.logFunnel('claim_submitted', session.locationId, user);
    await clearClaimSession(telegramId);
    await replyWithKeyboardRemoved(ctx, MESSAGES.pendingReview);
    return true;
  }

  if (decided.action === 'claim') {
    const transferred = await runtime.transferCardToUser(session.locationId, user.id, {
      claimMethod: 'telegram_contact',
    });
    if (!transferred || transferred.ok === false) {
      const errMsg = transferred?.error || MESSAGES.error;
      if (transferred?.status === 409) {
        await clearClaimSession(telegramId);
        await replyWithKeyboardRemoved(ctx, MESSAGES.taken);
        return true;
      }
      await replyWithKeyboardRemoved(ctx, errMsg);
      return true;
    }
    if (runtime.logFunnel) await runtime.logFunnel('claim_success', session.locationId, user);
    let loginToken = null;
    try {
      const issued = await issueClaimLoginToken(user.id, { secret: runtime.secret });
      if (issued.ok) loginToken = issued.token;
    } catch (err) {
      console.warn('[claim-telegram] login token', err.message);
    }
    const base = runtime.getPublicBaseUrl ? runtime.getPublicBaseUrl() : publicBaseUrl();
    await clearClaimSession(telegramId);
    await replyWithKeyboardRemoved(
      ctx,
      formatSuccessMessage({
        locationId: session.locationId,
        title: loc?.title || '',
        loginToken,
        base,
      })
    );
    return true;
  }

  await replyWithKeyboardRemoved(ctx, decided.message || MESSAGES.error);
  return true;
}

module.exports.handleBotStart = handleBotStart;
module.exports.handleBotContact = handleBotContact;
module.exports.startLimiter = startLimiter;
module.exports.contactLimiter = contactLimiter;

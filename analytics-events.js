'use strict';

/**
 * Per-event analytics log (table analytics_events, migration 020).
 * Every row = one action: who (user id / hashed visit), when, which card,
 * from which device and traffic source. Never stores phones, IPs, full UA,
 * raw browser session ids, or raw ad click ids (fbclid, gclid, ttclid, yclid).
 * Writes go through the service-role client; the table is not readable by anon.
 */
const crypto = require('crypto');
const { supabaseClient } = require('./supabaseClient.js');
const dimensions = require('./analytics-dimensions.js');

const TABLE = process.env.SUPABASE_ANALYTICS_EVENTS_TABLE || 'analytics_events';

const CTA_TYPES = [
  'call',
  'chat',
  'directions',
  'map_focus',
  'share',
  'favorite',
  'order',
  'claim',
  'review',
  'report',
  'dive',
];

const OTHER_TYPES = [
  'view',
  'page_view',
  'search',
  'login',
  'register',
  'donate',
  'subscribe',
  'support',
  'pwa',
  'catalog_click',
  'claim_cta_click',
  'claim_registration_started',
  'claim_registration_completed',
  'claim_submitted',
  'claim_success',
  'claim_tg_start',
  'claim_tg_contact',
];

const EVENT_TYPES = new Set([...CTA_TYPES, ...OTHER_TYPES]);

const CLAIM_FUNNEL_TYPES = [
  'claim_cta_click',
  'claim_registration_started',
  'claim_registration_completed',
  'claim_submitted',
  'claim_success',
  'claim_tg_start',
  'claim_tg_contact',
];

const LOCATION_TYPES = new Set([...CTA_TYPES, 'view', ...CLAIM_FUNNEL_TYPES]);

const BOT_RE =
  /bot|crawl|spider|slurp|lighthouse|headless|preview|facebookexternalhit|embedly|curl\/|wget|python-|node-fetch|axios|go-http|okhttp|vercel-screenshot/i;

const MAX_SCAN_ROWS = 10000;
const PAGE = 1000;

function clip(value, max) {
  const s = String(value == null ? '' : value).trim();
  return s ? s.slice(0, max) : null;
}

function cleanToken(value, max = 64) {
  const s = String(value == null ? '' : value)
    .trim()
    .replace(/[^\w.\-/:@ ]/g, '')
    .slice(0, max);
  return s || null;
}

const CLICK_NET_BY_KEY = [
  ['fbclid', 'meta'],
  ['gclid', 'google'],
  ['ttclid', 'tiktok'],
  ['yclid', 'yandex'],
];
const CLICK_NETS = new Set(CLICK_NET_BY_KEY.map(([, net]) => net));
const CLICK_ID_KEYS = new Set(CLICK_NET_BY_KEY.map(([key]) => key));
const SEARCH_SOURCES = new Set(['ai', 'suggest', 'map', 'catalog']);
const META_DROP = new Set([
  ...CLICK_ID_KEYS,
  'sid',
  'session',
  'session_id',
  'ip',
  'phone',
  'ua',
  'user_agent',
  'useragent',
  'password',
  'login',
  'email',
  'contact',
  'district',
  'category',
]);

let pepperWarned = false;

function sessionPepper() {
  const pepper = String(process.env.ANALYTICS_SESSION_PEPPER || '');
  if (!pepper && !pepperWarned && process.env.NODE_ENV === 'production') {
    pepperWarned = true;
    console.warn(
      '[analytics] ANALYTICS_SESSION_PEPPER is empty; session ids are still hashed, set a pepper so the hash cannot be replayed from the browser id'
    );
  }
  return pepper;
}

/** sha256(pepper || browser sid), 32 hex chars. Raw visit ids are never stored. */
function hashSessionId(raw) {
  const sid = String(raw == null ? '' : raw).trim();
  if (!sid || sid.length > 200) return null;
  return crypto.createHash('sha256').update(sessionPepper() + sid, 'utf8').digest('hex').slice(0, 32);
}

function hasClickValue(value) {
  return String(value == null ? '' : value).trim().length > 0;
}

/** One network label. First present id wins: Meta, Google, TikTok, Yandex. */
function clickNetFromUtm(utm) {
  if (!utm || typeof utm !== 'object') return null;
  for (const [key, net] of CLICK_NET_BY_KEY) {
    if (hasClickValue(utm[key])) return net;
  }
  const named = String(utm.click_net || utm.clickNet || '')
    .trim()
    .toLowerCase();
  return CLICK_NETS.has(named) ? named : null;
}

function isAdminTraffic({ path, role } = {}) {
  if (String(role || '').trim().toLowerCase() === 'admin') return true;
  const pathOnly = String(path || '').trim().split('?')[0].split('#')[0];
  if (!pathOnly) return false;
  return pathOnly === '/admin' || pathOnly === '/admin.html' || pathOnly.startsWith('/admin/');
}

function isAdminEventRow(row) {
  return isAdminTraffic({ path: row?.path, role: row?.user_role });
}

const NOTRACK_COOKIE = 'mf_notrack';
const NOTRACK_MAX_AGE_MS = 63072000 * 1000;

function hasNotrackCookie(req) {
  const v = String(req?.cookies?.[NOTRACK_COOKIE] ?? '').trim().toLowerCase();
  return v === '1' || v === 'true' || v === 'yes';
}

function notrackCookieOptions() {
  return {
    httpOnly: false,
    secure: process.env.NODE_ENV === 'production' || !!process.env.VERCEL,
    sameSite: 'lax',
    maxAge: NOTRACK_MAX_AGE_MS,
    path: '/',
  };
}

function setNotrackCookie(res) {
  if (!res || typeof res.cookie !== 'function') return;
  res.cookie(NOTRACK_COOKIE, '1', notrackCookieOptions());
}

function isInternalMeta(row) {
  const meta = row?.meta;
  if (!meta || typeof meta !== 'object') return false;
  return meta.internal === 1 || meta.internal === true || meta.notrack === 1 || meta.notrack === true;
}

/** Admin paths/roles, opted-out browsers, or rows marked internal. */
function isExcludedEventRow(row) {
  return isAdminEventRow(row) || isInternalMeta(row);
}

function isPublicKpiTraffic(req, { path, role } = {}) {
  if (hasNotrackCookie(req)) return false;
  return !isAdminTraffic({ path, role });
}

function parseResultCount(value) {
  if (value == null || value === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.min(32767, Math.round(n));
}

function normalizeSearchSource(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'ai' || s === 'ai_gemini' || s === 'ai_catalog' || s === 'gemini' || s === 'voice') return 'ai';
  if (s === 'suggest' || s === 'suggestion' || s === 'suggestions') return 'suggest';
  if (s === 'map') return 'map';
  if (SEARCH_SOURCES.has(s)) return s;
  return 'catalog';
}

function normalizeReportReason(raw) {
  const s = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z_]/g, '')
    .slice(0, 24);
  if (s === 'stale_phone' || s === 'location') return s;
  return null;
}

/** Memory/DB dedupe key. Only a session hash plus a card id — never an IP. */
function stalePhoneDedupeKey(sessionHash, locationId) {
  const sid = String(sessionHash || '').trim();
  const loc = String(locationId || '').trim();
  if (!/^[0-9a-f]{32}$/.test(sid) || !loc) return '';
  return `${sid}|${loc.slice(0, 80)}`;
}

const SEARCH_ROUTERS = new Set(['local', 'gemini', 'cache']);
const SEARCH_AREAS = new Set(['sviatoshyn', 'borshchahivka', 'akademmistechko', 'kotsiubynske']);

function buildSearchMeta({ query, source, resultCount, matched, engine, service, subcategory, area, router } = {}) {
  const q = clip(query, 80);
  const src = normalizeSearchSource(source);
  const count = parseResultCount(resultCount);
  const didMatch = count == null ? Boolean(matched) : count > 0;
  const meta = { source: src, matched: didMatch };
  if (q) meta.q = q;
  if (count != null) {
    meta.result_count = count;
    if (count === 0) meta.zero = 1;
  }
  const route = String(router || '').trim().toLowerCase();
  if (SEARCH_ROUTERS.has(route)) meta.router = route;
  const areaKey = String(area || '').trim().toLowerCase();
  if (SEARCH_AREAS.has(areaKey)) meta.area = areaKey;
  const subKey = clip(subcategory, 40);
  if (subKey) meta.subcategory = subKey;
  const serviceName = clip(service, 120);
  if (serviceName) meta.service = serviceName;
  if (src === 'ai') {
    const kind = String(engine || '').trim().toLowerCase();
    if (kind === 'gemini' || kind === 'catalog') meta.engine = kind;
    else if (route === 'gemini') meta.engine = 'gemini';
    else if (route === 'local') meta.engine = 'catalog';
  }
  return { meta, resultCount: count, source: src };
}

function isMissingTable(error) {
  if (!error) return false;
  return (
    error.code === '42P01' ||
    error.code === 'PGRST205' ||
    String(error.message || '').includes('Could not find the table')
  );
}

/** Coarse device info from User-Agent; the raw UA is not stored. */
function parseDevice(ua) {
  const s = String(ua || '');
  if (!s) return { deviceType: null, os: null, browser: null };
  let deviceType = 'desktop';
  if (/iPad|Tablet|PlayBook|Silk|(Android(?!.*Mobile))/i.test(s)) deviceType = 'tablet';
  else if (/Mobi|iPhone|iPod|Android|Windows Phone/i.test(s)) deviceType = 'mobile';

  let os = 'other';
  if (/Android/i.test(s)) os = 'Android';
  else if (/iPhone|iPad|iPod|iOS/i.test(s)) os = 'iOS';
  else if (/Windows/i.test(s)) os = 'Windows';
  else if (/Mac OS X|Macintosh/i.test(s)) os = 'macOS';
  else if (/CrOS/i.test(s)) os = 'ChromeOS';
  else if (/Linux/i.test(s)) os = 'Linux';

  let browser = 'other';
  if (/Telegram/i.test(s)) browser = 'Telegram';
  else if (/Viber/i.test(s)) browser = 'Viber';
  else if (/Instagram/i.test(s)) browser = 'Instagram';
  else if (/FBAN|FBAV|FB_IAB|FBIOS/i.test(s)) browser = 'Facebook';
  else if (/TikTok|musical_ly|BytedanceWebview/i.test(s)) browser = 'TikTok';
  else if (/SamsungBrowser/i.test(s)) browser = 'Samsung';
  else if (/Edg\//i.test(s)) browser = 'Edge';
  else if (/OPR\/|Opera/i.test(s)) browser = 'Opera';
  else if (/Firefox|FxiOS/i.test(s)) browser = 'Firefox';
  else if (/CriOS|Chrome\//i.test(s)) browser = 'Chrome';
  else if (/Safari/i.test(s)) browser = 'Safari';
  return { deviceType, os, browser };
}

/** Host of an external referrer (own site and empty → null). */
function referrerHost(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;
  try {
    const u = new URL(s);
    let host = (u.hostname || '').toLowerCase().replace(/^www\./, '');
    if (u.protocol === 'android-app:') host = (u.hostname || u.host || '').toLowerCase();
    if (!host) return null;
    if (/(^|\.)mapfix\.com\.ua$|vercel\.app$|^localhost$|^127\./.test(host)) return null;
    return host.slice(0, 80);
  } catch {
    return null;
  }
}

function normalizeUtm(utm) {
  if (!utm || typeof utm !== 'object') return {};
  return {
    utm_source: cleanToken(utm.source || utm.utm_source, 48),
    utm_medium: cleanToken(utm.medium || utm.utm_medium, 48),
    utm_campaign: cleanToken(utm.campaign || utm.utm_campaign, 64),
  };
}

/** Extra UTM fields have no columns. Ad click ids become a network label only. */
function attributionMeta(utm) {
  if (!utm || typeof utm !== 'object') return {};
  const out = {};
  const content = cleanToken(utm.content || utm.utm_content, 48);
  const term = cleanToken(utm.term || utm.utm_term, 48);
  const clickNet = clickNetFromUtm(utm);
  if (content) out.content = content;
  if (term) out.term = term;
  if (clickNet) out.click_net = clickNet;
  return out;
}

/** Flags the browser may set. Anything else in body.meta is ignored. */
function clientEventMeta(meta) {
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return {};
  const out = {};
  if (meta.returning === 1 || meta.returning === '1' || meta.returning === true) out.returning = 1;
  if (meta.standalone === 1 || meta.standalone === '1' || meta.standalone === true) out.standalone = 1;
  return out;
}

function buildEventFields({ utm, meta, body } = {}) {
  const source = utm !== undefined ? utm : body && typeof body === 'object' ? body.utm : undefined;
  const explicit = meta && typeof meta === 'object' && !Array.isArray(meta) ? meta : {};
  return {
    columns: normalizeUtm(source),
    meta: safeMeta({
      ...attributionMeta(source),
      ...clientEventMeta(body && typeof body === 'object' ? body.meta : null),
      ...explicit,
    }),
  };
}

function safeMeta(meta) {
  if (!meta || typeof meta !== 'object') return {};
  const out = {};
  // Search rows need q/source/matched/zero/result_count plus click_net.
  for (const [k, v] of Object.entries(meta)) {
    if (Object.keys(out).length >= 16) break;
    const key = String(k).slice(0, 32);
    if (!key || META_DROP.has(key)) continue;
    if (v == null) continue;
    if (typeof v === 'boolean' || typeof v === 'number') {
      if (key === 'result_count') {
        const count = parseResultCount(v);
        if (count == null) continue;
        out[key] = count;
      } else {
        out[key] = v;
      }
    } else if (key === 'click_net') {
      const net = String(v).trim().toLowerCase();
      if (CLICK_NETS.has(net)) out[key] = net;
    } else {
      out[key] = String(v).slice(0, 140);
    }
  }
  return out;
}

function withTimeout(promise, ms) {
  return Promise.race([
    promise,
    new Promise((resolve) => setTimeout(() => resolve({ error: { message: 'timeout' } }), ms)),
  ]);
}

function isMissingColumn(error, column) {
  if (!error) return false;
  const msg = String(error.message || '');
  if (!msg.includes(column)) return false;
  return error.code === '42703' || error.code === 'PGRST204' || /schema cache|could not find/i.test(msg);
}

let resultCountColumn = true;
let dimensionColumns = true;
let locationResolver = null;

/** Server lookup for a card when the handler did not pass the location object. */
function setLocationResolver(fn) {
  locationResolver = typeof fn === 'function' ? fn : null;
}

/**
 * District and category are taken from the card (or, with no card, from the
 * path the server already stored). Client fields of the same name are ignored.
 * A missing card does not throw: the columns stay empty ("невідомо" in reports).
 */
async function attachDimensions(row, opts = {}) {
  const next = { ...(row || {}) };
  delete next.district;
  delete next.category;
  let loc = opts.location && typeof opts.location === 'object' ? opts.location : null;
  const fromPath = dimensions.pathDimensions(next.path);
  if (!loc) {
    const id = next.location_id || fromPath.locationId || '';
    if (id && locationResolver) {
      try {
        const found = await Promise.race([
          Promise.resolve().then(() => locationResolver(id)),
          new Promise((resolve) => setTimeout(() => resolve(null), 800)),
        ]);
        if (found && typeof found === 'object') loc = found;
      } catch (_) {
        loc = null;
      }
    }
  }
  if (loc) {
    const district = dimensions.cardDistrict(loc);
    const category = dimensions.cardCategory(loc);
    if (district) next.district = district;
    if (category) next.category = category;
    return next;
  }
  if (fromPath.district) next.district = fromPath.district;
  if (fromPath.category) next.category = fromPath.category;
  return next;
}

/**
 * Build the row that would be inserted. Does not write. Session id is hashed.
 * @returns {{ ok: true, row: object } | { ok: false, skipped: string }}
 */
function prepareEventRow(req, { type, locationId = null, meta = null, sid, utm, ref, path, user, resultCount } = {}) {
  const t = String(type || '').trim().toLowerCase();
  if (!EVENT_TYPES.has(t)) return { ok: false, skipped: 'type' };
  const ua = req?.headers?.['user-agent'] || '';
  if (BOT_RE.test(ua)) return { ok: false, skipped: 'bot' };
  const body = req?.body && typeof req.body === 'object' ? req.body : {};
  const who = user || req?.authUser || null;
  const device = parseDevice(ua);
  const fields = buildEventFields({ utm, meta, body });
  const rawSid = sid !== undefined ? sid : body.sid;
  const row = {
    event_type: t,
    location_id: locationId ? clip(locationId, 80) : null,
    user_id: who?.id ? String(who.id).slice(0, 64) : null,
    user_role: who?.role ? String(who.role).slice(0, 16) : null,
    session_id: hashSessionId(rawSid),
    path: clip(path !== undefined ? path : body.path, 160),
    referrer_host: referrerHost(ref !== undefined ? ref : body.ref),
    ...fields.columns,
    device_type: device.deviceType,
    os: device.os,
    browser: device.browser,
    meta: fields.meta,
  };
  const count = parseResultCount(resultCount != null ? resultCount : fields.meta.result_count);
  if (t === 'search' && count != null) row.result_count = count;
  return { ok: true, row };
}

function payloadForInsert(row) {
  const payload = { ...row };
  if (!resultCountColumn || payload.result_count == null) delete payload.result_count;
  if (!dimensionColumns) {
    delete payload.district;
    delete payload.category;
  }
  return payload;
}

async function insertEventRow(row) {
  let payload = payloadForInsert(row);
  let { error } = await withTimeout(supabaseClient.from(TABLE).insert(payload), 1500);
  if (error && row.result_count != null && resultCountColumn && isMissingColumn(error, 'result_count')) {
    resultCountColumn = false;
    console.warn(
      '[analytics-events] result_count column missing; count stays in meta until migration 023 is applied and the process restarts'
    );
    payload = payloadForInsert(row);
    ({ error } = await withTimeout(supabaseClient.from(TABLE).insert(payload), 1500));
  }
  if (
    error &&
    dimensionColumns &&
    (isMissingColumn(error, 'district') || isMissingColumn(error, 'category'))
  ) {
    dimensionColumns = false;
    console.warn('[analytics-events] district/category columns missing; apply migration 024 and restart');
    payload = payloadForInsert(row);
    ({ error } = await withTimeout(supabaseClient.from(TABLE).insert(payload), 1500));
  }
  return error;
}

/**
 * Record one event. Never throws; resolves quickly (timeout 1.5 s) so it can be
 * awaited inside request handlers (serverless functions may freeze after reply).
 */
async function logEvent(req, opts = {}) {
  try {
    if (hasNotrackCookie(req)) return { ok: true, skipped: 'notrack' };
    const prepared = prepareEventRow(req, opts);
    if (!prepared.ok) return prepared;
    const row = await attachDimensions(prepared.row, opts);
    const error = await insertEventRow(row);
    if (error) {
      if (!isMissingTable(error)) console.warn('[analytics-events] insert', error.message);
      return { ok: false, missing: isMissingTable(error) };
    }
    return { ok: true };
  } catch (err) {
    console.warn('[analytics-events] log', err.message);
    return { ok: false };
  }
}

/** True when this session already reported a stale number for the card within the window. */
async function hasRecentStalePhone(sessionHash, locationId, withinMs = 15 * 60 * 1000) {
  if (!stalePhoneDedupeKey(sessionHash, locationId)) return false;
  try {
    const since = new Date(Date.now() - withinMs).toISOString();
    const { data, error } = await withTimeout(
      supabaseClient
        .from(TABLE)
        .select('id, meta')
        .eq('event_type', 'report')
        .eq('session_id', sessionHash)
        .eq('location_id', String(locationId).slice(0, 80))
        .gte('created_at', since)
        .limit(8),
      1200
    );
    if (error || !Array.isArray(data)) return false;
    return data.some((row) => row?.meta?.reason === 'stale_phone');
  } catch {
    return false;
  }
}

/* ---------- Kyiv-time ranges ---------- */

function kyivDayKey(date = new Date()) {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/Kyiv',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date);
  } catch {
    return new Date(date).toISOString().slice(0, 10);
  }
}

function kyivOffsetMs(date) {
  const parts = {};
  for (const p of new Intl.DateTimeFormat('en-US', {
    timeZone: 'Europe/Kyiv',
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(date)) {
    parts[p.type] = p.value;
  }
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour % 24, +parts.minute, +parts.second);
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

/** UTC instant of 00:00 Kyiv time on YYYY-MM-DD. */
function kyivDayStart(ymd) {
  const [y, m, d] = String(ymd).split('-').map(Number);
  const guess = Date.UTC(y, m - 1, d);
  let t = guess - kyivOffsetMs(new Date(guess));
  const off2 = kyivOffsetMs(new Date(t));
  if (guess - off2 !== t) t = guess - off2;
  return new Date(t);
}

function shiftDay(ymd, days) {
  const [y, m, d] = String(ymd).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days, 12)).toISOString().slice(0, 10);
}

const YMD_RE = /^\d{4}-\d{2}-\d{2}$/;

/** range=today|yesterday|7d|30d|90d|all or from/to=YYYY-MM-DD (Kyiv days, inclusive). */
function parseRange(query = {}) {
  const today = kyivDayKey();
  let fromDay = null;
  let toDay = null;
  let key = String(query.range || '').trim() || 'all';
  if (YMD_RE.test(String(query.from || '')) || YMD_RE.test(String(query.to || ''))) {
    key = 'custom';
    fromDay = YMD_RE.test(String(query.from || '')) ? String(query.from) : null;
    toDay = YMD_RE.test(String(query.to || '')) ? String(query.to) : today;
    if (fromDay && toDay < fromDay) [fromDay, toDay] = [toDay, fromDay];
  } else if (key === 'today') {
    fromDay = today;
    toDay = today;
  } else if (key === 'yesterday') {
    fromDay = shiftDay(today, -1);
    toDay = fromDay;
  } else if (/^\d{1,3}d$/.test(key)) {
    const n = Math.min(366, Math.max(1, parseInt(key, 10)));
    fromDay = shiftDay(today, -(n - 1));
    toDay = today;
  } else {
    key = 'all';
  }
  return {
    key,
    fromDay,
    toDay,
    from: fromDay ? kyivDayStart(fromDay).toISOString() : null,
    to: toDay ? kyivDayStart(shiftDay(toDay, 1)).toISOString() : null,
  };
}

/* ---------- Reading ---------- */

function resolveTypes(raw) {
  const parts = String(raw || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  const out = new Set();
  for (const p of parts) {
    if (p === 'all') return null;
    if (p === 'cta') CTA_TYPES.forEach((t) => out.add(t));
    else if (p === 'location') LOCATION_TYPES.forEach((t) => out.add(t));
    else if (EVENT_TYPES.has(p)) out.add(p);
  }
  return out.size ? [...out] : null;
}

async function fetchEvents({ types = null, from = null, to = null, locationId = null, userId = null, sessionIds = null, maxRows = MAX_SCAN_ROWS } = {}) {
  const rows = [];
  let truncated = false;
  for (let offset = 0; offset < maxRows; offset += PAGE) {
    let q = supabaseClient.from(TABLE).select('*');
    if (types && types.length) q = types.length === 1 ? q.eq('event_type', types[0]) : q.in('event_type', types);
    if (from) q = q.gte('created_at', from);
    if (to) q = q.lt('created_at', to);
    if (locationId) q = q.eq('location_id', locationId);
    if (userId) q = q.eq('user_id', userId);
    if (sessionIds) q = q.in('session_id', sessionIds);
    const { data, error } = await q.order('created_at', { ascending: false }).order('id', { ascending: false }).range(offset, offset + PAGE - 1);
    if (error) {
      if (isMissingTable(error)) return { ok: false, missing: true, rows: [] };
      return { ok: false, error, rows };
    }
    rows.push(...(data || []));
    if (!data || data.length < PAGE) break;
    if (offset + PAGE >= maxRows) truncated = true;
  }
  return { ok: true, rows, truncated };
}

/* ---------- Aggregation ---------- */

const SOURCE_NAMES = [
  [/google\./, 'Google'],
  [/(^|\.)facebook\.com$|^fb\.|^m\.facebook/, 'Facebook'],
  [/instagram/, 'Instagram'],
  [/telegram|^t\.me$/, 'Telegram'],
  [/viber/, 'Viber'],
  [/tiktok/, 'TikTok'],
  [/^t\.co$|twitter|^x\.com$/, 'X'],
  [/bing\./, 'Bing'],
  [/yandex|duckduckgo/, 'Пошуковик'],
];

function sourceLabel(row) {
  if (!row) return null;
  if (row.utm_source) return [row.utm_source, row.utm_medium, row.utm_campaign].filter(Boolean).join(' / ');
  if (row.referrer_host) {
    for (const [re, name] of SOURCE_NAMES) if (re.test(row.referrer_host)) return name;
    return row.referrer_host;
  }
  return null;
}

function deviceLabel(row) {
  if (!row || !row.device_type) return null;
  const type = { mobile: 'телефон', tablet: 'планшет', desktop: 'комп’ютер' }[row.device_type] || row.device_type;
  return [type, row.os, row.browser].filter((x) => x && x !== 'other').join(' · ');
}

function maskLogin(login) {
  const s = String(login || '');
  const digits = s.replace(/\D/g, '');
  if (/^\+?[\d\s()-]{8,}$/.test(s) && digits.length >= 9) {
    return `${s.startsWith('+') ? '+' : ''}${digits.slice(0, 3)}•••${digits.slice(-2)}`;
  }
  return s;
}

function countInto(map, key, n = 1) {
  if (key == null || key === '') return;
  map.set(key, (map.get(key) || 0) + n);
}

function topList(map, limit = 30) {
  return [...map.entries()]
    .map(([key, count]) => ({ key, count }))
    .sort((a, b) => b.count - a.count || String(a.key).localeCompare(String(b.key)))
    .slice(0, limit);
}

function dayRange(fromDay, toDay) {
  const out = [];
  if (!fromDay || !toDay) return out;
  let d = fromDay;
  for (let i = 0; i < 400 && d <= toDay; i++) {
    out.push(d);
    d = shiftDay(d, 1);
  }
  return out;
}

/**
 * @param rows analytics_events rows (newest first)
 * @param ctx { locations, users, profiles, catalog, sessionSources, range, limit, offset }
 */
function buildDrill(rows, ctx = {}) {
  const {
    locations = [],
    users = [],
    profiles = {},
    catalog = {},
    sessionSources = new Map(),
    range = { key: 'all' },
    limit = 50,
    offset = 0,
  } = ctx;
  const locById = new Map(locations.map((l) => [String(l.id), l]));
  const userById = new Map(users.map((u) => [String(u.id), u]));

  const userInfo = (id, role) => {
    if (!id) return null;
    const u = userById.get(String(id));
    const company = profiles?.[id]?.companyName || '';
    return {
      id: String(id),
      name: company || maskLogin(u?.login) || 'користувач',
      role: u?.role || role || '',
    };
  };

  const locInfo = (id) => {
    if (!id) return null;
    const l = locById.get(String(id));
    const catName = l ? catalog?.[l.cat]?.name || l.cat || '' : '';
    return {
      id: String(id),
      title: l?.title || String(id),
      catName,
      address: l?.address || '',
      exists: Boolean(l),
      deleted: Boolean(l && l.deletedAt),
    };
  };

  const byType = new Map();
  const byDay = new Map();
  const byLoc = new Map();
  const byDevice = new Map();
  const bySource = new Map();
  const byPath = new Map();
  const byQuery = new Map();
  const byUser = new Map();
  const sessions = new Set();
  const loggedUsers = new Set();
  let loggedIn = 0;
  let legacy = 0;

  const sourceFor = (r) => sourceLabel(r) || sessionSources.get(r.session_id) || null;

  for (const r of rows) {
    countInto(byType, r.event_type);
    const day = kyivDayKey(new Date(r.created_at));
    countInto(byDay, day);
    if (r.legacy) legacy += 1;
    if (r.session_id) sessions.add(r.session_id);
    if (r.user_id) {
      loggedIn += 1;
      loggedUsers.add(r.user_id);
      countInto(byUser, r.user_id);
    }
    countInto(byDevice, deviceLabel(r) || (r.legacy ? 'невідомо (старі дані)' : 'невідомо'));
    countInto(bySource, sourceFor(r) || (r.legacy ? 'невідомо (старі дані)' : 'прямий / невідомо'));
    if (r.event_type === 'page_view' && r.path) countInto(byPath, r.path);
    if (r.event_type === 'search' && r.meta?.q) countInto(byQuery, String(r.meta.q).toLowerCase());
    if (r.location_id) {
      const id = String(r.location_id);
      if (!byLoc.has(id)) byLoc.set(id, { count: 0, byType: {} });
      const b = byLoc.get(id);
      b.count += 1;
      b.byType[r.event_type] = (b.byType[r.event_type] || 0) + 1;
    }
  }

  let days = [];
  const firstDay = range.fromDay || (rows.length ? kyivDayKey(new Date(rows[rows.length - 1].created_at)) : null);
  const lastDay = range.toDay || (rows.length ? kyivDayKey() : null);
  if (firstDay && lastDay) {
    const span = dayRange(firstDay, lastDay);
    days = (span.length <= 366 ? span : span.slice(-366)).map((d) => ({ day: d, count: byDay.get(d) || 0 }));
  }

  const byLocation = [...byLoc.entries()]
    .map(([id, b]) => {
      const info = locInfo(id);
      const l = locById.get(id);
      return { ...info, count: b.count, byType: b.byType, viewsAllTime: Number(l?.views) || 0 };
    })
    .sort((a, b) => b.count - a.count || a.title.localeCompare(b.title))
    .slice(0, 200);

  const lim = Math.max(1, Math.min(200, Number(limit) || 50));
  const off = Math.max(0, Number(offset) || 0);
  const events = rows.slice(off, off + lim).map((r) => ({
    id: r.id,
    at: r.created_at,
    type: r.event_type,
    location: locInfo(r.location_id),
    user: userInfo(r.user_id, r.user_role),
    role: r.user_role || (r.user_id ? '' : 'guest'),
    session: r.session_id ? String(r.session_id).slice(0, 8) : null,
    device: deviceLabel(r),
    source: sourceFor(r),
    path: r.path || null,
    meta: r.meta || {},
    legacy: Boolean(r.legacy),
  }));

  return {
    range,
    total: rows.length,
    legacyCount: legacy,
    uniqueSessions: sessions.size,
    loggedInEvents: loggedIn,
    uniqueUsers: loggedUsers.size,
    byType: Object.fromEntries(byType),
    byDay: days,
    byLocation,
    byDevice: topList(byDevice, 20),
    bySource: topList(bySource, 20),
    byPath: topList(byPath, 30),
    byQuery: topList(byQuery, 40),
    byUser: topList(byUser, 30).map((x) => ({ ...userInfo(x.key), count: x.count })),
    events,
    offset: off,
    limit: lim,
    hasMore: off + lim < rows.length,
  };
}

/** First known traffic source per session (from page_view rows). */
async function sessionSourcesFor(sessionIds, to) {
  const out = new Map();
  const ids = [...new Set(sessionIds.filter(Boolean))].slice(0, 300);
  if (!ids.length) return out;
  for (let i = 0; i < ids.length; i += 100) {
    const chunk = ids.slice(i, i + 100);
    let q = supabaseClient
      .from(TABLE)
      .select('session_id, utm_source, utm_medium, utm_campaign, referrer_host, created_at')
      .eq('event_type', 'page_view')
      .in('session_id', chunk)
      .or('utm_source.not.is.null,referrer_host.not.is.null');
    if (to) q = q.lt('created_at', to);
    const { data, error } = await q.order('created_at', { ascending: true }).limit(1000);
    if (error) break;
    for (const r of data || []) {
      if (!out.has(r.session_id)) {
        const label = sourceLabel(r);
        if (label) out.set(r.session_id, label);
      }
    }
  }
  return out;
}


/** Count view/call events for one card since a timestamp. Bots never reach the table. Admin and opted-out traffic is ignored. */
async function countLocationEvents(locationId, { since, types = ['view', 'call'] } = {}) {
  const id = String(locationId || '').trim();
  const out = { views: 0, calls: 0, available: false };
  if (!id) return out;
  const from = since || new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  try {
    const { data, error } = await withTimeout(
      supabaseClient
        .from(TABLE)
        .select('event_type, path, user_role')
        .eq('location_id', id)
        .in('event_type', types)
        .gte('created_at', from)
        .limit(MAX_SCAN_ROWS),
      2000
    );
    if (error) {
      if (!isMissingTable(error)) console.warn('[analytics-events] count location', error.message);
      return out;
    }
    out.available = true;
    for (const row of data || []) {
      if (isExcludedEventRow(row)) continue;
      if (row.event_type === 'view') out.views += 1;
      else if (row.event_type === 'call') out.calls += 1;
    }
    return out;
  } catch (err) {
    console.warn('[analytics-events] count location', err.message);
    return out;
  }
}

/** Count rows by event_type for a time range. Does not invent values when the table is missing. */
async function countEventsByType({ types, from = null, to = null, locationIds = null } = {}) {
  const wanted = [...new Set((types || []).map((t) => String(t || '').trim()).filter(Boolean))];
  const counts = Object.fromEntries(wanted.map((t) => [t, 0]));
  if (!wanted.length) return { ok: true, counts, available: true };
  const ids = Array.isArray(locationIds) ? [...new Set(locationIds.map((id) => String(id || '').trim()).filter(Boolean))] : null;
  try {
    const pages = [];
    for (let offset = 0; offset < MAX_SCAN_ROWS; offset += PAGE) {
      let q = supabaseClient.from(TABLE).select('event_type, location_id, path, user_role');
      q = wanted.length === 1 ? q.eq('event_type', wanted[0]) : q.in('event_type', wanted);
      if (from) q = q.gte('created_at', from);
      if (to) q = q.lt('created_at', to);
      if (ids && ids.length && ids.length <= 200) q = q.in('location_id', ids);
      const { data, error } = await withTimeout(
        q.order('created_at', { ascending: false }).range(offset, offset + PAGE - 1),
        2500
      );
      if (error) {
        if (isMissingTable(error)) return { ok: false, missing: true, available: false, counts };
        return { ok: false, error, available: false, counts };
      }
      pages.push(...(data || []));
      if (!data || data.length < PAGE) break;
    }
    const allow = ids && ids.length > 200 ? new Set(ids) : null;
    for (const row of pages) {
      if (isExcludedEventRow(row)) continue;
      if (allow && !allow.has(String(row.location_id || ''))) continue;
      if (Object.prototype.hasOwnProperty.call(counts, row.event_type)) counts[row.event_type] += 1;
    }
    return { ok: true, available: true, counts };
  } catch (err) {
    console.warn('[analytics-events] count types', err.message);
    return { ok: false, available: false, counts };
  }
}

module.exports = {
  TABLE,
  CTA_TYPES,
  OTHER_TYPES,
  EVENT_TYPES,
  LOCATION_TYPES,
  CLAIM_FUNNEL_TYPES,
  countLocationEvents,
  countEventsByType,
  CLICK_NETS,
  parseDevice,
  referrerHost,
  logEvent,
  prepareEventRow,
  hashSessionId,
  clickNetFromUtm,
  isAdminTraffic,
  isAdminEventRow,
  isExcludedEventRow,
  isInternalMeta,
  isPublicKpiTraffic,
  hasNotrackCookie,
  setNotrackCookie,
  NOTRACK_COOKIE,
  parseResultCount,
  normalizeSearchSource,
  normalizeReportReason,
  stalePhoneDedupeKey,
  hasRecentStalePhone,
  buildSearchMeta,
  normalizeUtm,
  attributionMeta,
  clientEventMeta,
  buildEventFields,
  parseRange,
  resolveTypes,
  fetchEvents,
  buildDrill,
  sessionSourcesFor,
  sourceLabel,
  deviceLabel,
  maskLogin,
  kyivDayKey,
  kyivDayStart,
  shiftDay,
  setLocationResolver,
  attachDimensions,
};

'use strict';

/**
 * Admin view «Контакти за джерелами»: card contacts per week, per card and per
 * traffic channel, read from analytics_events (raw rows, 180-day retention).
 * Sessions are attributed to the first non-direct channel seen in the window.
 * Telegram-bot claim events have no browser session, so they inherit the
 * channel of the latest browser session that opened or clicked that card.
 */
const analyticsEvents = require('./analytics-events.js');

const VISIT_TYPES = ['page_view', 'view'];
const CONTACT_TYPES = ['call', 'chat'];
const CLAIM_TYPES = ['claim_cta_click', 'claim_tg_start', 'claim_tg_contact', 'claim_submitted', 'claim_success'];
const TYPES = [...VISIT_TYPES, ...CONTACT_TYPES, 'directions', ...CLAIM_TYPES];

const CHANNELS = [
  { key: 'ktsb', label: 'KTSB-Live (ktsb)' },
  { key: 'tg_invite', label: 'Telegram-запрошення (tg_invite)' },
  { key: 'facebook', label: 'Facebook (fb_*, facebook)' },
  { key: 'instagram', label: 'Instagram' },
  { key: 'google', label: 'Google органіка' },
  { key: 'telegram', label: 'Telegram (інше)' },
  { key: 'other', label: 'Інші джерела' },
  { key: 'direct', label: 'Прямі заходи' },
  { key: 'unknown', label: 'Невідомо (бот Telegram)' },
];
const CHANNEL_LABEL = Object.fromEntries(CHANNELS.map((c) => [c.key, c.label]));

function channelOf(row) {
  const src = String(row?.utm_source || '').trim().toLowerCase();
  if (src) {
    if (src === 'ktsb' || src.startsWith('ktsb')) return 'ktsb';
    if (src === 'tg_invite') return 'tg_invite';
    if (src === 'fb' || src.startsWith('fb_') || src.startsWith('facebook')) return 'facebook';
    if (src.startsWith('instagram') || src === 'ig' || src.startsWith('ig_')) return 'instagram';
    if (src.startsWith('google')) return 'google';
    if (src === 'telegram' || src === 'tg' || src.startsWith('tg_') || src.startsWith('telegram')) return 'telegram';
    return 'other';
  }
  const host = String(row?.referrer_host || '').trim().toLowerCase();
  if (!host) return 'direct';
  if (/(^|\.)google\.|googlequicksearchbox/.test(host)) return 'google';
  if (/facebook\.com$|^fb\.|^m\.facebook/.test(host)) return 'facebook';
  if (/instagram/.test(host)) return 'instagram';
  if (/telegram|^t\.me$/.test(host)) return 'telegram';
  if (host === 'mapfix.com.ua' || host.endsWith('.mapfix.com.ua')) return 'direct';
  return 'other';
}

function ymdWeekStart(ymd) {
  const [y, m, d] = String(ymd).split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d, 12));
  const dow = (date.getUTCDay() + 6) % 7; // Monday = 0
  date.setUTCDate(date.getUTCDate() - dow);
  return date.toISOString().slice(0, 10);
}

function pct(part, whole) {
  if (!whole) return null;
  return Math.round((part / whole) * 1000) / 10;
}

function emptyBucket() {
  return {
    visitSessions: new Set(),
    viewSessions: new Set(),
    contactSessions: new Set(),
    views: 0,
    calls: 0,
    chats: 0,
    directions: 0,
    claimClicks: 0,
    claimTgStarts: 0,
    claimTgContacts: 0,
    claimSubmitted: 0,
    claimSuccess: 0,
  };
}

function addRow(bucket, row, sessionKey) {
  const t = row.event_type;
  if (sessionKey) bucket.visitSessions.add(sessionKey);
  if (t === 'view') {
    bucket.views += 1;
    if (sessionKey) bucket.viewSessions.add(sessionKey);
  } else if (t === 'call') bucket.calls += 1;
  else if (t === 'chat') bucket.chats += 1;
  else if (t === 'directions') bucket.directions += 1;
  else if (t === 'claim_cta_click') bucket.claimClicks += 1;
  else if (t === 'claim_tg_start') bucket.claimTgStarts += 1;
  else if (t === 'claim_tg_contact') bucket.claimTgContacts += 1;
  else if (t === 'claim_submitted') bucket.claimSubmitted += 1;
  else if (t === 'claim_success') bucket.claimSuccess += 1;
  if ((t === 'call' || t === 'chat') && sessionKey) bucket.contactSessions.add(sessionKey);
}

function finish(bucket) {
  const visits = bucket.visitSessions.size;
  const viewSessions = bucket.viewSessions.size;
  const contactSessions = bucket.contactSessions.size;
  return {
    visits,
    viewSessions,
    views: bucket.views,
    calls: bucket.calls,
    chats: bucket.chats,
    contacts: bucket.calls + bucket.chats,
    contactSessions,
    directions: bucket.directions,
    claimClicks: bucket.claimClicks,
    claimTgStarts: bucket.claimTgStarts,
    claimTgContacts: bucket.claimTgContacts,
    claimSubmitted: bucket.claimSubmitted,
    claimSuccess: bucket.claimSuccess,
    visitToContact: pct(contactSessions, visits),
    viewToContact: pct(contactSessions, viewSessions),
  };
}

function isBotSession(sid) {
  return String(sid || '').startsWith('tg:');
}

/**
 * rows: analytics_events rows (any order). locations: [{id,title}].
 * Returns { weeks:[], channels:[], cards:[], totals }.
 */
function buildContactMetrics(rows, { locations = [], fromDay = null, toDay = null, cardLimit = 25 } = {}) {
  const clean = (rows || [])
    .filter((r) => r && !r.legacy && !analyticsEvents.isExcludedEventRow(r) && TYPES.includes(r.event_type))
    .slice()
    .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)) || (Number(a.id) || 0) - (Number(b.id) || 0));

  // 1) Channel per browser session: first non-direct channel in the window.
  const sessionChannel = new Map();
  for (const r of clean) {
    const sid = r.session_id;
    if (!sid || isBotSession(sid)) continue;
    const ch = channelOf(r);
    const prev = sessionChannel.get(sid);
    if (!prev || (prev === 'direct' && ch !== 'direct')) sessionChannel.set(sid, ch);
  }

  // 2) Latest browser channel per card, for Telegram-bot claim events.
  const cardChannel = new Map();
  const titles = new Map((locations || []).map((l) => [String(l.id), String(l.title || l.id)]));
  const weeks = new Map();
  const channels = new Map();
  const cards = new Map();
  const total = emptyBucket();

  for (const r of clean) {
    const sid = r.session_id || null;
    let ch;
    if (sid && !isBotSession(sid)) {
      ch = sessionChannel.get(sid) || channelOf(r);
      if (r.location_id) cardChannel.set(String(r.location_id), ch);
    } else if (isBotSession(sid) || r.event_type.startsWith('claim_tg')) {
      ch = (r.location_id && cardChannel.get(String(r.location_id))) || 'unknown';
    } else {
      ch = channelOf(r);
    }
    const sessionKey = sid && !isBotSession(sid) ? sid : null;
    const day = analyticsEvents.kyivDayKey(new Date(r.created_at));
    const week = ymdWeekStart(day);
    if (!weeks.has(week)) weeks.set(week, emptyBucket());
    if (!channels.has(ch)) channels.set(ch, emptyBucket());
    addRow(weeks.get(week), r, sessionKey);
    addRow(channels.get(ch), r, sessionKey);
    addRow(total, r, sessionKey);
    if (r.location_id && r.event_type !== 'page_view') {
      const id = String(r.location_id);
      if (!cards.has(id)) cards.set(id, { bucket: emptyBucket(), channels: new Map() });
      const c = cards.get(id);
      addRow(c.bucket, r, sessionKey);
      if (r.event_type === 'call' || r.event_type === 'chat' || r.event_type === 'view') {
        c.channels.set(ch, (c.channels.get(ch) || 0) + 1);
      }
    }
  }

  const weekRows = [...weeks.entries()]
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([week, bucket]) => ({ week, ...finish(bucket) }));
  const channelRows = CHANNELS.filter((c) => channels.has(c.key)).map((c) => ({
    key: c.key,
    label: c.label,
    ...finish(channels.get(c.key)),
  }));
  channelRows.sort((a, b) => b.contacts - a.contacts || b.visits - a.visits);
  const cardRows = [...cards.entries()]
    .map(([id, c]) => {
      const top = [...c.channels.entries()].sort((a, b) => b[1] - a[1])[0];
      return {
        id,
        title: titles.get(id) || id,
        topChannel: top ? CHANNEL_LABEL[top[0]] || top[0] : '',
        ...finish(c.bucket),
      };
    })
    .filter((row) => row.contacts > 0 || row.claimClicks > 0 || row.claimSuccess > 0 || row.views > 0)
    .sort((a, b) => b.contacts - a.contacts || b.claimSuccess - a.claimSuccess || b.views - a.views)
    .slice(0, cardLimit);

  return {
    fromDay,
    toDay,
    totals: finish(total),
    weeks: weekRows,
    channels: channelRows,
    cards: cardRows,
  };
}

async function loadContactMetrics({ weeks = 8, locations = [] } = {}) {
  const n = Math.min(26, Math.max(1, parseInt(weeks, 10) || 8));
  const today = analyticsEvents.kyivDayKey();
  const fromDay = analyticsEvents.shiftDay(ymdWeekStart(today), -7 * (n - 1));
  const from = analyticsEvents.kyivDayStart(fromDay).toISOString();
  const res = await analyticsEvents.fetchEvents({ types: TYPES, from, maxRows: 30000 });
  if (!res.ok) {
    return { ok: false, available: false, missing: Boolean(res.missing), weeks: n, fromDay, toDay: today };
  }
  return {
    ok: true,
    available: true,
    truncated: Boolean(res.truncated),
    weeksCount: n,
    ...buildContactMetrics(res.rows, { locations, fromDay, toDay: today }),
  };
}

module.exports = { CHANNELS, TYPES, channelOf, ymdWeekStart, buildContactMetrics, loadContactMetrics };

'use strict';

// Daily ceiling for bytes the server downloads from Supabase.
// The counter is per Europe/Kyiv day and shared across instances when the
// runtime cache is available. Reads stop at the ceiling; writes still go through.

const { getNamed, setNamed } = require('./data-snapshot-cache.js');

const DEFAULT_LIMIT = 500 * 1024 * 1024;
const FLUSH_MS = 60000;

let state = { day: '', bytes: 0, warned: false, at: 0 };
let flushTimer = null;
let refreshing = null;

function limitBytes() {
  const raw = Number(process.env.SUPABASE_EGRESS_DAILY_BYTES);
  if (Number.isFinite(raw) && raw === 0) return 0;
  if (Number.isFinite(raw) && raw > 0) return raw;
  return DEFAULT_LIMIT;
}

function kyivDay(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Kyiv',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

function cacheKey(day) {
  return `egress:${day}`;
}

function resetIfNewDay(day) {
  if (state.day === day) return;
  state = { day, bytes: 0, warned: false, at: 0 };
}

async function refresh() {
  const day = kyivDay();
  resetIfNewDay(day);
  if (Date.now() - state.at < 5000 && state.at) return state;
  if (refreshing) return refreshing;
  refreshing = (async () => {
    const shared = await getNamed(cacheKey(day));
    const remote = shared && shared.day === day ? Number(shared.bytes) || 0 : 0;
    if (state.day !== day) resetIfNewDay(day);
    if (remote > state.bytes) state.bytes = remote;
    state.at = Date.now();
    refreshing = null;
    return state;
  })().catch(() => {
    refreshing = null;
    state.at = Date.now();
    return state;
  });
  return refreshing;
}

function scheduleFlush() {
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    const day = state.day;
    const bytes = state.bytes;
    if (!day) return;
    setNamed(cacheKey(day), { day, bytes }, 36 * 60 * 60).catch(() => {});
  }, FLUSH_MS);
  if (flushTimer.unref) flushTimer.unref();
}

function record(bytes) {
  const n = Number(bytes) || 0;
  if (n <= 0) return;
  const day = kyivDay();
  resetIfNewDay(day);
  state.bytes += n;
  state.at = Date.now();
  const cap = limitBytes();
  if (cap > 0 && state.bytes >= cap && !state.warned) {
    state.warned = true;
    console.warn(
      `[egress] денний ліміт ${Math.round(cap / (1024 * 1024))} МБ вичерпано, нові читання Supabase зупинено`
    );
  }
  scheduleFlush();
}

async function allowRead() {
  const cap = limitBytes();
  if (cap === 0) return true;
  const snap = await refresh();
  return snap.bytes < cap;
}

function status() {
  const cap = limitBytes();
  const day = kyivDay();
  resetIfNewDay(day);
  return {
    day: state.day || day,
    bytes: state.bytes,
    limitBytes: cap,
    remainingBytes: cap === 0 ? null : Math.max(0, cap - state.bytes),
    blocked: cap > 0 && state.bytes >= cap,
  };
}

function resetForTests() {
  state = { day: '', bytes: 0, warned: false, at: 0 };
  if (flushTimer) clearTimeout(flushTimer);
  flushTimer = null;
  refreshing = null;
}

module.exports = {
  allowRead,
  record,
  status,
  kyivDay,
  limitBytes,
  resetForTests,
  FLUSH_MS,
};

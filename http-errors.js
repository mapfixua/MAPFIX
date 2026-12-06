'use strict';

/**
 * One JSON line per server error. Stacks stay off the response and off
 * production logs (Vercel already keeps the platform trace).
 */
function logError(tag, err, extra) {
  const error = err instanceof Error ? err : new Error(String(err || 'error'));
  const entry = {
    level: 'error',
    tag: String(tag || 'app').slice(0, 80),
    message: String(error.message || 'error').slice(0, 500),
    time: new Date().toISOString(),
  };
  if (extra && typeof extra === 'object') {
    if (extra.method) entry.method = String(extra.method).slice(0, 12);
    if (extra.path) entry.path = String(extra.path).slice(0, 180);
    if (extra.status) entry.status = Number(extra.status) || undefined;
  }
  if (!process.env.VERCEL && process.env.NODE_ENV !== 'production' && error.stack) {
    entry.stack = String(error.stack).split('\n').slice(0, 8).join('\n');
  }
  console.error(JSON.stringify(entry));
}

function safeClientMessage(err, fallback) {
  const msg = String(err && err.message ? err.message : '').replace(/\s+/g, ' ').trim();
  if (!msg || msg.length > 180) return fallback;
  if (/postgres|supabase|sql|syntax|stack|secret|token|password|econn|jwt|service_role|duplicate key|violates|column/i.test(msg)) {
    return fallback;
  }
  if (!/[А-Яа-яІіЇїЄєҐґ]/.test(msg)) return fallback;
  return msg;
}

function clientError(res, status, err, fallback, tag) {
  const code = Number(status) || 500;
  logError(tag || 'api', err, { status: code, path: res.req && res.req.path, method: res.req && res.req.method });
  const message = code >= 500 ? fallback : safeClientMessage(err, fallback);
  if (!res.headersSent) res.status(code).json({ error: message });
}

module.exports = { logError, safeClientMessage, clientError };

const { createClient } = require('@supabase/supabase-js');
const { allowRead, record } = require('./egress-budget.js');
const fs = require('fs');
const path = require('path');

function loadEnvFile() {
  const envPath = path.join(__dirname, '.env');
  if (!fs.existsSync(envPath)) return;
  fs.readFileSync(envPath, 'utf8')
    .split(/\r?\n/)
    .forEach((line) => {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) return;
      const eq = trimmed.indexOf('=');
      if (eq === -1) return;
      const key = trimmed.slice(0, eq).trim();
      const val = trimmed.slice(eq + 1).trim();
      if (!process.env[key]) process.env[key] = val;
    });
}

loadEnvFile();

const supabaseUrl =
  process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '';
const supabaseKey =
  process.env.SUPABASE_SERVICE_ROLE_KEY ||
  process.env.SUPABASE_ANON_KEY ||
  process.env.VITE_SUPABASE_ANON_KEY ||
  '';

if (!supabaseUrl || !supabaseKey) {
  console.warn('[supabase] Задайте VITE_SUPABASE_URL та VITE_SUPABASE_ANON_KEY у .env');
}

if (
  (process.env.VERCEL || process.env.NODE_ENV === 'production') &&
  !process.env.SUPABASE_SERVICE_ROLE_KEY
) {
  console.error(
    JSON.stringify({
      level: 'error',
      tag: 'supabase',
      message:
        'SUPABASE_SERVICE_ROLE_KEY is not set. The server is falling back to the anon key, so private writes will fail.',
    })
  );
}

const nativeFetch = globalThis.fetch ? globalThis.fetch.bind(globalThis) : null;

async function budgetedFetch(url, options) {
  const method = String((options && options.method) || 'GET').toUpperCase();
  if ((method === 'GET' || method === 'HEAD') && !(await allowRead())) {
    const error = new TypeError('daily supabase egress budget reached');
    error.code = 'EGRESS_BUDGET';
    throw error;
  }
  const response = await nativeFetch(url, options);
  const header = Number(response.headers && response.headers.get && response.headers.get('content-length'));
  if (Number.isFinite(header) && header > 0) {
    record(header);
  } else if (response && typeof response.clone === 'function') {
    response
      .clone()
      .arrayBuffer()
      .then((buf) => record(buf.byteLength))
      .catch(() => {});
  }
  return response;
}

const supabaseClient = createClient(supabaseUrl, supabaseKey, {
  global: { fetch: budgetedFetch },
});

/**
 * Server-only client. Never falls back to the anon key: tables such as
 * import_candidates are not readable or writable by anon/authenticated.
 * Returns null when SUPABASE_SERVICE_ROLE_KEY is missing.
 */
function getServiceRoleClient() {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '';
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
  if (!url || !key) return null;
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: budgetedFetch },
  });
}

const USERS_TABLE = process.env.SUPABASE_USERS_TABLE || 'users';

function mapUserRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    login: row.login,
    passwordHash: row.passwordHash ?? row.password_hash ?? null,
    role: row.role,
    phone: row.phone ?? null,
    email: row.email ?? null,
    telegramId: row.telegramId ?? row.telegram_id ?? null,
    telegramLinkedAt: row.telegramLinkedAt ?? row.telegram_linked_at ?? null,
    googleId: row.googleId ?? row.google_id ?? null,
    appleId: row.appleId ?? row.apple_id ?? null,
    createdAt: row.createdAt ?? row.created_at ?? null,
  };
}

function toUserRow(user) {
  // Live Supabase `users` table uses camelCase `passwordHash` (not password_hash).
  const row = {
    id: user.id,
    login: user.login,
    passwordHash: user.passwordHash,
    role: user.role,
  };
  if (user.phone) row.phone = user.phone;
  if (user.email) row.email = user.email;
  // OAuth columns are added separately — table may not have them yet.
  return row;
}

module.exports = {
  supabaseClient,
  getServiceRoleClient,
  USERS_TABLE,
  mapUserRow,
  toUserRow,
};

'use strict';

/**
 * Shared list and helpers for the manual JSON/CSV backup.
 * The export contains phones and password hashes. Keep the folder private.
 */

const PROD_REF = 'ckjnslghayotuxyrihcu';

const TABLES = [
  { name: 'users', conflict: 'id', csv: true, csvOmit: /password|token|secret|hash/i },
  { name: 'provider_profiles', conflict: 'user_id', csv: true },
  { name: 'locations', conflict: 'id', csv: true },
  { name: 'catalog_snapshots', conflict: 'id', csv: false },
  { name: 'claim_requests', conflict: 'id', csv: true },
  { name: 'service_orders', conflict: 'id', csv: true },
  { name: 'client_favorites', conflict: 'client_id,location_id', csv: true },
  { name: 'location_reviews', conflict: 'id', csv: true },
  { name: 'moderation_reports', conflict: 'id', csv: true },
  { name: 'catalog_clicks', conflict: 'click_key', csv: true },
];

function csvCell(value) {
  if (value == null) return '';
  const text = typeof value === 'object' ? JSON.stringify(value) : String(value);
  if (/[",\n\r]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

function rowsToCsv(rows, { omit } = {}) {
  const keys = [];
  const seen = new Set();
  for (const row of rows || []) {
    for (const key of Object.keys(row)) {
      if (omit && omit.test(key)) continue;
      if (seen.has(key)) continue;
      seen.add(key);
      keys.push(key);
    }
  }
  const lines = [keys.join(',')];
  for (const row of rows || []) {
    lines.push(keys.map((key) => csvCell(row[key])).join(','));
  }
  return `${lines.join('\n')}\n`;
}

function assertRestoreAllowed({ url, confirm, allowProduction } = {}) {
  if (confirm !== 'RESTORE') {
    return {
      ok: false,
      error: 'Додайте --confirm RESTORE. Без цього відновлення не запускається.',
    };
  }
  const host = String(url || '');
  if (!host) return { ok: false, error: 'Немає SUPABASE_URL.' };
  if (host.includes(PROD_REF) && !allowProduction) {
    return {
      ok: false,
      error:
        'Це адреса продової бази. Додайте --allow-production лише якщо свідомо відновлюєте прод.',
    };
  }
  return { ok: true };
}

module.exports = {
  PROD_REF,
  TABLES,
  csvCell,
  rowsToCsv,
  assertRestoreAllowed,
};

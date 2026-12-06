'use strict';

/**
 * Upsert a backup folder back into Supabase. Does not delete rows that are
 * absent from the file.
 *
 *   node scripts/restore-data.js --from backups/2026-12-06-10-00 --confirm RESTORE
 *
 * Refuses the production project ref unless you also pass --allow-production.
 */

const fs = require('fs');
const path = require('path');
const { getServiceRoleClient } = require('../supabaseClient.js');
const { TABLES, assertRestoreAllowed } = require('./backup-tables.js');

function hasFlag(flag) {
  return process.argv.includes(flag);
}

function argValue(flag) {
  const index = process.argv.indexOf(flag);
  if (index === -1) return '';
  return process.argv[index + 1] || '';
}

async function restoreTables({ client, fromDir }) {
  const summary = {};
  for (const table of TABLES) {
    const file = path.join(fromDir, `${table.name}.json`);
    if (!fs.existsSync(file)) {
      summary[table.name] = { skipped: true };
      console.log(`[restore] ${table.name}: файлу немає, пропуск`);
      continue;
    }
    const rows = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!Array.isArray(rows) || !rows.length) {
      summary[table.name] = { rows: 0 };
      console.log(`[restore] ${table.name}: 0`);
      continue;
    }
    const chunk = 200;
    for (let i = 0; i < rows.length; i += chunk) {
      const part = rows.slice(i, i + chunk);
      const { error } = await client.from(table.name).upsert(part, { onConflict: table.conflict });
      if (error) throw new Error(`${table.name}: ${error.message}`);
    }
    summary[table.name] = { rows: rows.length };
    console.log(`[restore] ${table.name}: ${rows.length}`);
  }
  return summary;
}

async function main() {
  const fromDir = path.resolve(argValue('--from') || '');
  const gate = assertRestoreAllowed({
    url: process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '',
    confirm: argValue('--confirm'),
    allowProduction: hasFlag('--allow-production'),
  });
  if (!gate.ok) {
    console.error(gate.error);
    process.exit(1);
  }
  if (!fromDir || !fs.existsSync(path.join(fromDir, 'manifest.json'))) {
    console.error('Вкажіть --from з текою, де лежить manifest.json.');
    process.exit(1);
  }
  const client = getServiceRoleClient();
  if (!client) {
    console.error('Потрібен SUPABASE_SERVICE_ROLE_KEY. Ключ у команду не передавайте.');
    process.exit(1);
  }
  await restoreTables({ client, fromDir });
  console.log('[restore] готово. Рядки, яких не було у файлі, не видалялись.');
}

if (require.main === module) {
  main().catch((err) => {
    console.error('[restore]', err && err.message ? err.message : err);
    process.exit(1);
  });
}

module.exports = { restoreTables };

'use strict';

/**
 * Export the tables the site cannot rebuild from memory.
 *
 *   node scripts/export-data.js
 *   node scripts/export-data.js --out backups/manual
 *
 * Needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY. Prints counts, not rows.
 * The folder backups/ is gitignored. JSON includes password hashes; CSV of
 * users does not.
 */

const fs = require('fs');
const path = require('path');
const { getServiceRoleClient } = require('../supabaseClient.js');
const { TABLES, rowsToCsv } = require('./backup-tables.js');

function argValue(flag) {
  const index = process.argv.indexOf(flag);
  if (index === -1) return '';
  return process.argv[index + 1] || '';
}

function defaultOutDir() {
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
  return path.join('backups', stamp);
}

async function fetchAll(client, table) {
  const page = 1000;
  const rows = [];
  for (let from = 0; ; from += page) {
    const { data, error } = await client.from(table).select('*').range(from, from + page - 1);
    if (error) {
      const missing = /does not exist|schema cache|Could not find the table/i.test(error.message || '');
      if (missing) return { rows: [], missing: true };
      throw new Error(`${table}: ${error.message}`);
    }
    const batch = data || [];
    rows.push(...batch);
    if (batch.length < page) break;
  }
  return { rows, missing: false };
}

async function exportTables({ client, outDir }) {
  fs.mkdirSync(outDir, { recursive: true });
  const manifest = { createdAt: new Date().toISOString(), tables: {} };
  for (const table of TABLES) {
    const { rows, missing } = await fetchAll(client, table.name);
    const jsonPath = path.join(outDir, `${table.name}.json`);
    fs.writeFileSync(jsonPath, JSON.stringify(rows, null, 2));
    if (table.csv) {
      fs.writeFileSync(
        path.join(outDir, `${table.name}.csv`),
        rowsToCsv(rows, { omit: table.csvOmit })
      );
    }
    manifest.tables[table.name] = { rows: rows.length, missing: Boolean(missing) };
    console.log(`[backup] ${table.name}: ${rows.length}${missing ? ' (таблиці немає)' : ''}`);
  }
  fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  return manifest;
}

async function main() {
  const client = getServiceRoleClient();
  if (!client) {
    console.error('Потрібен SUPABASE_SERVICE_ROLE_KEY і SUPABASE_URL. Ключ у команду не передавайте.');
    process.exit(1);
  }
  const outDir = path.resolve(argValue('--out') || defaultOutDir());
  const manifest = await exportTables({ client, outDir });
  console.log(`[backup] записано ${outDir} (${Object.keys(manifest.tables).length} таблиць)`);
}

if (require.main === module) {
  main().catch((err) => {
    console.error('[backup]', err && err.message ? err.message : err);
    process.exit(1);
  });
}

module.exports = { exportTables, fetchAll };

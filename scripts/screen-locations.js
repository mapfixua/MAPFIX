#!/usr/bin/env node
'use strict';

/**
 * Read-only audit: screen a JSON export of locations (array of rows with
 * id,title,text,address,phone,cat,business_status,lat,lng,deleted,...).
 * Usage: node scripts/screen-locations.js export.json [--json]
 * Never writes to the database.
 */

const fs = require('fs');
const { screenLocation, buildScreeningIndex } = require('../location-screening.js');

const file = process.argv[2];
if (!file) {
  console.error('Usage: node scripts/screen-locations.js export.json [--json]');
  process.exit(1);
}
const rows = JSON.parse(fs.readFileSync(file, 'utf8'));
const live = rows.filter((r) => !(r.deleted || r.deleted_at || r.deletedAt));
const index = buildScreeningIndex(live);
const flagged = [];
for (const row of live) {
  const result = screenLocation(row, { index });
  if (result.verdict !== 'ok') flagged.push({ id: row.id, title: row.title, address: row.address, ...result });
}
if (process.argv.includes('--json')) {
  console.log(JSON.stringify({ total: live.length, flagged }, null, 2));
} else {
  const counts = { block: 0, review: 0 };
  for (const f of flagged) {
    counts[f.verdict] += 1;
    console.log(`${f.verdict.toUpperCase().padEnd(6)} ${f.id}  ${String(f.title).slice(0, 50)}  <- ${f.reasons.map((r) => r.message).join(' | ')}`);
  }
  console.log(`\nscreened ${live.length}: block ${counts.block}, review ${counts.review}, ok ${live.length - flagged.length}`);
}

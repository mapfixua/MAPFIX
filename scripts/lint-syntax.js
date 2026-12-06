'use strict';

/**
 * Syntax check for first-party JavaScript. No style rules: the repo has no
 * ESLint config, and a new one would fail on the existing files.
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const SKIP = new Set(['node_modules', 'backups', '.git']);

function walk(dir, out) {
  for (const name of fs.readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const full = path.join(dir, name);
    const stat = fs.statSync(full);
    if (stat.isDirectory()) walk(full, out);
    else if (name.endsWith('.js')) out.push(full);
  }
}

const files = [];
walk(ROOT, files);
let failed = 0;
for (const file of files) {
  const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  if (result.status !== 0) {
    failed += 1;
    process.stderr.write(result.stderr || result.stdout || `${file} failed\n`);
  }
}
if (!files.length) {
  console.error('Жодного файлу для перевірки');
  process.exit(1);
}
if (failed) {
  console.error(`Синтаксис: ${failed} з ${files.length}`);
  process.exit(1);
}
console.log(`Синтаксис: ${files.length} файлів`);

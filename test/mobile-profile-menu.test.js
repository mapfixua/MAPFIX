'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('open profile menu raises the header above the mobile map dock', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'public/css/mapfix-map.css'), 'utf8');
  const js = fs.readFileSync(path.join(__dirname, '..', 'public/js/mapfix-app.js'), 'utf8');
  const html = fs.readFileSync(path.join(__dirname, '..', 'public/index.html'), 'utf8');

  assert.match(css, /\.top-header \{[^}]*z-index: 10;/);
  assert.match(css, /\.ux-dock \{[\s\S]*?z-index: 12;/);
  assert.match(css, /#uxSearchHere \{[\s\S]*?z-index: 12;/);
  assert.match(css, /#app-shell\.search-suggest-open \.top-header\.user-menu-open \{\s*z-index: 40;/);
  assert.match(css, /\.top-header\.user-menu-open \{ z-index: 40; \}/);
  assert.match(css, /#app-shell\.search-suggest-open \.top-header \{\s*z-index: 36;/);
  assert.match(js, /classList\.add\('user-menu-open'\)/);
  assert.match(js, /classList\.remove\('user-menu-open'\)/);
  assert.match(html, /mapfix-map\.css\?v=25/);
});

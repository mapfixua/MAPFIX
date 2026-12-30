'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('mobile search suggestions sit above the dock and sheet and follow the visual viewport', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'public/css/mapfix-map.css'), 'utf8');
  const js = fs.readFileSync(path.join(__dirname, '..', 'public/js/mapfix-app.js'), 'utf8');
  assert.match(css, /#app-shell\.search-suggest-open #map-container \{\s*z-index: 36;/);
  assert.match(css, /#app-shell\.search-suggest-open \.ux-dock/);
  assert.match(css, /#app-shell\.search-suggest-open \.top-header \{\s*z-index: 36;/);
  assert.match(css, /#app-shell\.search-suggest-open \.search-suggest \{/);
  assert.match(css, /max-height: var\(--search-suggest-max, 42dvh\)/);
  assert.match(css, /overflow-y: auto/);
  assert.match(js, /function syncSearchSuggestViewport/);
  assert.match(js, /visualViewport/);
  assert.match(js, /search-suggest-open/);
  assert.match(js, /box\.style\.maxHeight = max \+ 'px'/);
});

test('voice search errors are short Ukrainian toasts without raw SpeechRecognition codes', () => {
  const js = fs.readFileSync(path.join(__dirname, '..', 'public/js/mapfix-app.js'), 'utf8');
  assert.doesNotMatch(js, /Помилка розпізнавання: /);
  assert.doesNotMatch(js, /alert\('Помилка розпізнавання/);
  assert.match(js, /function voiceErrorMessage/);
  assert.match(js, /not-allowed/);
  assert.match(js, /service-not-allowed/);
  assert.match(js, /audio-capture/);
  assert.match(js, /no-speech/);
  assert.match(js, /network/);
  assert.match(js, /Дозвольте мікрофон у налаштуваннях сайту/);
  assert.match(js, /відкрийте сайт у Chrome/);
  assert.match(js, /showMapToast\(voiceErrorMessage\(event\.error\)\)/);
});

test('voice status and search suggestions sit above ux-dock while user-menu-open stays highest', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'public/css/mapfix-map.css'), 'utf8');
  const js = fs.readFileSync(path.join(__dirname, '..', 'public/js/mapfix-app.js'), 'utf8');
  const html = fs.readFileSync(path.join(__dirname, '..', 'public/index.html'), 'utf8');

  assert.match(css, /\.top-header:has\(\.search-suggest:not\(\[hidden\]\)\)/);
  assert.match(css, /\.top-header:has\(\.voice-status:not\(\.hidden\)\)/);
  assert.match(css, /#app-shell\.voice-status-open \.top-header[\s\S]*?z-index:\s*36/);
  assert.match(css, /#app-shell\.voice-status-open \.voice-status,[\s\S]*?\.voice-status:not\(\.hidden\)\s*\{\s*z-index:\s*36;/);
  assert.match(css, /#app-shell\.voice-status-open \.top-header\.user-menu-open[\s\S]*?z-index:\s*40/);
  assert.match(js, /classList\.add\('voice-status-open'\)/);
  assert.match(js, /classList\.remove\('voice-status-open'\)/);
  assert.match(html, /mapfix-map\.css\?v=26/);
  assert.match(html, /mapfix-app\.js\?v=38/);
});

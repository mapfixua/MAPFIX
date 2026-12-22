'use strict';

process.env.SUPABASE_URL = process.env.SUPABASE_URL || 'http://127.0.0.1:9';
process.env.SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY || 'test-anon-key';

const test = require('node:test');
const assert = require('node:assert/strict');
const { isUnknownScraper, isWatchedPath } = require('../bot-guard.js');
const { MAP_LOCATION_COLUMNS } = require('../locations-store.js');

const BROWSER =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

test('people and link previews are not treated as scrapers', () => {
  assert.equal(isUnknownScraper(BROWSER), false);
  assert.equal(isUnknownScraper('Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)'), false);
  assert.equal(isUnknownScraper('Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)'), false);
  assert.equal(isUnknownScraper('TelegramBot (like TwitterBot)'), false);
  assert.equal(isUnknownScraper('facebookexternalhit/1.1'), false);
  assert.equal(isUnknownScraper('Twitterbot/1.0'), false);
  assert.equal(isUnknownScraper('Viber'), false);
  assert.equal(isUnknownScraper('Mozilla/5.0 (compatible; Viber/21.0)'), false);
});

test('empty, AI bots and unknown scrapers are limited', () => {
  assert.equal(isUnknownScraper(''), true);
  assert.equal(isUnknownScraper('curl/8.5.0'), true);
  assert.equal(isUnknownScraper('python-requests/2.31'), true);
  assert.equal(isUnknownScraper('Mozilla/5.0 (compatible; Bytespider; https://example.com)'), true);
  assert.equal(isUnknownScraper('SemrushBot/7'), true);
  assert.equal(isUnknownScraper('GPTBot/1.0'), true);
  assert.equal(isUnknownScraper('OAI-SearchBot/1.0'), true);
  assert.equal(isUnknownScraper('PerplexityBot/1.0'), true);
  assert.equal(isUnknownScraper('ClaudeBot/1.0'), true);
});

test('only the public map and its data are watched', () => {
  assert.equal(isWatchedPath('/'), true);
  assert.equal(isWatchedPath('/kyiv/beauty'), true);
  assert.equal(isWatchedPath('/p/loc-1'), true);
  assert.equal(isWatchedPath('/api/data'), true);
  assert.equal(isWatchedPath('/api/map/cells'), true);
  assert.equal(isWatchedPath('/api/map/index.json'), true);
  assert.equal(isWatchedPath('/api/locations/loc-1'), true);
  assert.equal(isWatchedPath('/sitemap.xml'), true);
  assert.equal(isWatchedPath('/api/me'), false);
  assert.equal(isWatchedPath('/admin'), false);
  assert.equal(isWatchedPath('/css/mapfix-map.css'), false);
});

test('the map read does not ask for reviews, photos or schedule', () => {
  const columns = MAP_LOCATION_COLUMNS.split(',');
  for (const hidden of ['reviews', 'photos', 'schedule', 'working_hours', 'review_dates']) {
    assert.equal(columns.includes(hidden), false, hidden);
  }
  for (const needed of ['id', 'title', 'lat', 'lng', 'cat', 'address', 'prices', 'deleted_at']) {
    assert.equal(columns.includes(needed), true, needed);
  }
});

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const area = require('../public/js/search-area.js');

global.window = { MapfixSearchArea: area };
const phrase = require('../public/js/phrase-dict.js');

test('a spoken problem maps to a subcategory and a district', () => {
  const hit = phrase.resolve('тече кран біля Академмістечка');
  assert.equal(hit.cat, 'home');
  assert.equal(hit.sub, 'plumber');
  assert.equal(hit.area, 'akademmistechko');
  assert.equal(hit.place, null);
  assert.match(hit.label, /Сантехнік/);
});

test('dentistry and a neighbourhood outside the four districts stay local', () => {
  const tooth = phrase.resolve('болить зуб на Позняках');
  assert.equal(tooth.cat, 'medical');
  assert.equal(tooth.sub, 'dentistry');
  assert.equal(tooth.place, 'pozniaky');
  assert.equal(tooth.area, null);
});

test('an unknown sentence is not a phrase hit', () => {
  assert.equal(phrase.resolve('доброго ранку'), null);
});

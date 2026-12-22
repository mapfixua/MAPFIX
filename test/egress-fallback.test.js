'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('claim-telegram reads one card and a failed catalog read does not cache data.json', () => {
  const server = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  const claim = server.slice(server.indexOf('async function handleClaimTelegram'));
  const claimBody = claim.slice(0, claim.indexOf('app.get(\'/api/locations/:id/claim-telegram\''));
  assert.match(claimBody, /readPublicData\(\)/);
  assert.match(claimBody, /readLocationDetail\(locationId\)/);
  assert.doesNotMatch(claimBody, /readData\(/);
  assert.match(server, /setLastGoodSnapshot/);
  assert.match(server, /catalogFromSupabase/);
  assert.match(server, /mockLocations\.length > 200/);
  assert.match(server, /await rememberPublicCatalog\(data\)/);
  assert.doesNotMatch(
    server.slice(server.indexOf('async function readPublicData'), server.indexOf('async function readLocationDetail')),
    /setPublicSnapshot\(data/
  );
});

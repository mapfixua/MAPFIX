'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');

test('migration 029 keeps anon off private tables and trashed locations', () => {
  const sql = fs.readFileSync(
    path.join(root, 'supabase/migrations/029_lock_down_public_api.sql'),
    'utf8'
  );
  assert.match(sql, /CREATE POLICY "locations_public_select"/);
  assert.match(sql, /USING \(deleted_at IS NULL\)/);
  assert.match(sql, /TO anon, authenticated/);
  assert.match(sql, /'otp_codes'/);
  assert.match(sql, /'provider_profiles'/);
  assert.match(sql, /REVOKE ALL ON TABLE public\.%I FROM PUBLIC, anon, authenticated/);
  assert.match(sql, /DROP POLICY IF EXISTS "location_reviews_public_select"/);
  assert.match(sql, /SET search_path = public/);
  assert.doesNotMatch(sql, /CREATE POLICY "locations_insert_all"/);
  assert.doesNotMatch(sql, /CREATE POLICY "provider_profiles_select_all"/);
});

test('sync_database no longer reopens location and profile writes', () => {
  const sql = fs.readFileSync(path.join(root, 'supabase/sync_database.sql'), 'utf8');
  assert.doesNotMatch(sql, /CREATE POLICY "locations_insert_all"/);
  assert.doesNotMatch(sql, /CREATE POLICY "locations_select_all"/);
  assert.doesNotMatch(sql, /CREATE POLICY "provider_profiles_select_all"/);
  assert.match(sql, /CREATE POLICY "locations_service_all"/);
  assert.match(sql, /CREATE POLICY "provider_profiles_service_all"/);
});

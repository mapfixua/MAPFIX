'use strict';

const { getServiceRoleClient } = require('./supabaseClient.js');
const { screenLocation, screeningSummary } = require('./location-screening.js');

const TABLE = 'import_candidates';
const SERVICE_ROLE_ERROR = { message: 'SUPABASE_SERVICE_ROLE_KEY is not set' };
const WAVE_COLUMNS = 'wave';
const APPROVE_COLUMNS = 'id,status,dedup_status,needs_review,verification,wave';
const PUBLISH_COLUMNS = [
  'id',
  'place_id',
  'wave',
  'status',
  'dedup_status',
  'proposed_cat',
  'proposed_subcats',
  'proposed_services',
  'proposed_title',
  'proposed_phone',
  'proposed_address',
  'proposed_lat',
  'proposed_lng',
  'proposed_working_hours',
  'raw_payload',
  'business_status',
  'last_review_at',
  'review_dates',
  'verification',
].join(',');

function serviceClient() {
  const client = getServiceRoleClient();
  if (!client) return { client: null, error: SERVICE_ROLE_ERROR };
  return { client, error: null };
}

/**
 * Screen a candidate before it is stored. `block` is rejected outright (it can
 * never be approved or published), `review` is forced to manual review. The
 * result is kept in verification.screening so the admin can see why.
 * `existing` (optional live locations) adds duplicate checks.
 */
function applyScreening(candidate, existing) {
  const result = screenLocation(candidate, existing ? { existing } : {});
  const verification = {
    ...(candidate.verification && typeof candidate.verification === 'object' ? candidate.verification : {}),
    screening: screeningSummary(result),
  };
  let status = candidate.status || 'pending';
  let needsReview = Boolean(candidate.needs_review);
  let rejectReason = candidate.reject_reason || null;
  if (result.verdict === 'block') {
    status = 'rejected';
    needsReview = false;
    rejectReason = `screening_block: ${result.codes.join(',')}`.slice(0, 200);
  } else if (result.verdict === 'review') {
    needsReview = true;
  }
  return { result, verification, status, needsReview, rejectReason };
}

function rowFromCandidate(candidate, existing) {
  const screened = applyScreening(candidate, existing);
  return {
    place_id: candidate.place_id,
    wave: candidate.wave,
    raw_payload: candidate.raw_payload || {},
    proposed_cat: candidate.proposed_cat || null,
    proposed_subcats: candidate.proposed_subcats || [],
    proposed_services: candidate.proposed_services || [],
    proposed_title: candidate.proposed_title || '',
    proposed_phone: candidate.proposed_phone || '',
    proposed_address: candidate.proposed_address || '',
    proposed_lat: candidate.proposed_lat,
    proposed_lng: candidate.proposed_lng,
    proposed_working_hours: candidate.proposed_working_hours || '',
    classifier_confidence: candidate.classifier_confidence,
    classifier_reasoning: candidate.classifier_reasoning || '',
    verification: screened.verification,
    dedup_status: candidate.dedup_status,
    business_status: candidate.business_status || null,
    review_dates: candidate.review_dates || [],
    last_review_at: candidate.last_review_at || null,
    status: screened.status,
    needs_review: screened.needsReview,
    reject_reason: screened.rejectReason,
    updated_at: new Date().toISOString(),
  };
}

async function upsertImportCandidates(candidates, { existingLocations } = {}) {
  const list = Array.isArray(candidates) ? candidates : [];
  if (!list.length) return { ok: true, upserted: 0, kept: 0 };
  let upserted = 0;
  let kept = 0;
  for (const candidate of list) {
    const { client, error: clientError } = serviceClient();
    if (!client) return { ok: false, error: clientError, upserted, kept };
    const { data: existing, error: readError } = await client
      .from(TABLE)
      .select('id,status')
      .eq('place_id', candidate.place_id)
      .eq('wave', candidate.wave)
      .maybeSingle();
    if (readError) return { ok: false, error: readError, upserted, kept };
    if (existing && (existing.status === 'approved' || existing.status === 'published')) {
      kept += 1;
      continue;
    }
    const payload = rowFromCandidate(candidate, existingLocations);
    if (existing) {
      const { error } = await client.from(TABLE).update(payload).eq('id', existing.id);
      if (error) return { ok: false, error, upserted, kept };
    } else {
      const { error } = await client.from(TABLE).insert(payload);
      if (error) return { ok: false, error, upserted, kept };
    }
    upserted += 1;
  }
  return { ok: true, upserted, kept };
}

async function listImportCandidates({ wave, status, limit = 200 } = {}) {
  const { client, error: clientError } = serviceClient();
  if (!client) return { ok: false, error: clientError, rows: [] };
  let query = client.from(TABLE).select('*').order('created_at', { ascending: false }).limit(Math.min(500, Math.max(1, limit)));
  if (wave) query = query.eq('wave', wave);
  if (status) query = query.eq('status', status);
  const { data, error } = await query;
  if (error) return { ok: false, error, rows: [] };
  return { ok: true, rows: data || [] };
}

async function listImportCandidateWaves() {
  const { client, error: clientError } = serviceClient();
  if (!client) return { ok: false, error: clientError, waves: [] };
  const waves = new Set();
  const pageSize = 1000;
  for (let from = 0; from < 20000; from += pageSize) {
    const { data, error } = await client
      .from(TABLE)
      .select(WAVE_COLUMNS)
      .order('wave', { ascending: true })
      .range(from, from + pageSize - 1);
    if (error) return { ok: false, error, waves: [] };
    for (const row of data || []) {
      const wave = String(row?.wave || '').trim();
      if (wave) waves.add(wave);
    }
    if (!data || data.length < pageSize) break;
  }
  return { ok: true, waves: [...waves].sort((a, b) => a.localeCompare(b, 'uk')) };
}

async function getImportCandidatesByIds(ids, columns) {
  const { client, error: clientError } = serviceClient();
  if (!client) return { ok: false, error: clientError, rows: [] };
  const wanted = Array.isArray(ids) ? ids.map(String).filter(Boolean) : [];
  if (!wanted.length) return { ok: true, rows: [] };
  const select = columns || APPROVE_COLUMNS;
  const rows = [];
  for (let i = 0; i < wanted.length; i += 100) {
    const chunk = wanted.slice(i, i + 100);
    const { data, error } = await client.from(TABLE).select(select).in('id', chunk);
    if (error) return { ok: false, error, rows: [] };
    rows.push(...(data || []));
  }
  return { ok: true, rows };
}

async function listImportCandidatesNeedingClassify({ wave, afterId, limit = 20 } = {}) {
  const { client, error: clientError } = serviceClient();
  if (!client) return { ok: false, error: clientError, rows: [] };
  let query = client
    .from(TABLE)
    .select('*')
    .eq('status', 'needs_classify')
    .order('id', { ascending: true })
    .limit(Math.min(50, Math.max(1, Number(limit) || 20)));
  if (wave) query = query.eq('wave', wave);
  if (afterId) query = query.gt('id', afterId);
  const { data, error } = await query;
  if (error) return { ok: false, error, rows: [] };
  return { ok: true, rows: data || [] };
}

async function listStagedForDedup(wave) {
  const { client, error: clientError } = serviceClient();
  if (!client) return { ok: false, error: clientError, rows: [] };
  const rows = [];
  const pageSize = 1000;
  for (let from = 0; from < 20000; from += pageSize) {
    const { data, error } = await client
      .from(TABLE)
      .select('id,place_id,proposed_title,proposed_phone,proposed_lat,proposed_lng,dedup_status,status')
      .eq('wave', wave)
      .range(from, from + pageSize - 1);
    if (error) return { ok: false, error, rows };
    rows.push(...(data || []));
    if (!data || data.length < pageSize) break;
  }
  return { ok: true, rows };
}

async function getImportCandidate(id) {
  const { client, error: clientError } = serviceClient();
  if (!client) return { ok: false, error: clientError, row: null };
  const { data, error } = await client.from(TABLE).select('*').eq('id', id).maybeSingle();
  if (error) return { ok: false, error, row: null };
  return { ok: true, row: data };
}

async function updateImportCandidate(id, patch) {
  const { client, error: clientError } = serviceClient();
  if (!client) return { ok: false, error: clientError, row: null };
  const { data, error } = await client
    .from(TABLE)
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq('id', id)
    .select('*')
    .maybeSingle();
  if (error) return { ok: false, error, row: null };
  return { ok: true, row: data };
}

function screeningVerdict(row) {
  return row?.verification?.screening?.verdict || null;
}

function approvable(row) {
  if (!row || row.status !== 'pending') return false;
  // screening `block` never goes live; `review` needs a human (single approve), never bulk
  if (screeningVerdict(row) === 'block') return false;
  const dedup = String(row.dedup_status || '');
  return dedup === 'new' || dedup.startsWith('possible_branch_of ');
}

async function bulkApproveImportCandidates({ wave, ids } = {}) {
  const wanted = Array.isArray(ids) && ids.length ? new Set(ids.map((id) => String(id).toLowerCase())) : null;
  let listed;
  if (wanted) {
    listed = await getImportCandidatesByIds([...wanted], APPROVE_COLUMNS);
  } else {
    listed = await listImportCandidates({ wave, status: 'pending', limit: 500 });
  }
  if (!listed.ok) return listed;
  const targets = listed.rows.filter((row) => {
    if (wanted && !wanted.has(String(row.id).toLowerCase())) return false;
    if (wanted) return approvable(row);
    return (
      approvable(row) &&
      !row.needs_review &&
      screeningVerdict(row) !== 'review' &&
      String(row.dedup_status) === 'new'
    );
  });
  let approved = 0;
  for (const row of targets) {
    const updated = await updateImportCandidate(row.id, { status: 'approved' });
    if (!updated.ok) return { ok: false, error: updated.error, approved };
    approved += 1;
  }
  return { ok: true, approved, considered: listed.rows.length };
}

module.exports = {
  upsertImportCandidates,
  listImportCandidates,
  listImportCandidateWaves,
  getImportCandidatesByIds,
  listImportCandidatesNeedingClassify,
  listStagedForDedup,
  getImportCandidate,
  updateImportCandidate,
  bulkApproveImportCandidates,
  approvable,
  applyScreening,
  screeningVerdict,
  APPROVE_COLUMNS,
  PUBLISH_COLUMNS,
};

'use strict';

/**
 * Owner claim requests when the account phone does not match the card.
 * Production writes go to public.claim_requests (migration 027).
 * Tests inject an in-memory store through __setDeps.
 */

const crypto = require('crypto');
const { supabaseClient } = require('./supabaseClient.js');
const { requestStatusLabel } = require('./claim-invite.js');

const TABLE = process.env.SUPABASE_CLAIM_REQUESTS_TABLE || 'claim_requests';
const STATUSES = ['pending_review', 'approved', 'rejected'];
const NOTE_MAX = 1000;

const memory = { rows: [] };

const deps = {
  async insert(row) {
    const { data, error } = await supabaseClient.from(TABLE).insert(row).select('*').maybeSingle();
    if (error) return { ok: false, error, missing: isMissingTable(error) };
    return { ok: true, row: data };
  },
  async update(id, patch) {
    const { data, error } = await supabaseClient
      .from(TABLE)
      .update(patch)
      .eq('id', id)
      .select('*')
      .maybeSingle();
    if (error) return { ok: false, error, missing: isMissingTable(error) };
    return { ok: true, row: data };
  },
  async findById(id) {
    const { data, error } = await supabaseClient.from(TABLE).select('*').eq('id', id).maybeSingle();
    if (error) return { ok: false, error, missing: isMissingTable(error), row: null };
    return { ok: true, row: data || null };
  },
  async list({ status } = {}) {
    let q = supabaseClient.from(TABLE).select('*').order('created_at', { ascending: false }).limit(500);
    if (status) q = q.eq('status', status);
    const { data, error } = await q;
    if (error) return { ok: false, error, missing: isMissingTable(error), rows: [] };
    return { ok: true, rows: data || [] };
  },
  async findPending(locationId, userId) {
    const { data, error } = await supabaseClient
      .from(TABLE)
      .select('*')
      .eq('location_id', locationId)
      .eq('user_id', userId)
      .eq('status', 'pending_review')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) return { ok: false, error, missing: isMissingTable(error), row: null };
    return { ok: true, row: data || null };
  },
};

function isMissingTable(error) {
  const message = String(error?.message || error || '');
  return error?.code === '42P01' || /could not find the table|does not exist/i.test(message);
}

function __setDeps(overrides) {
  Object.assign(deps, overrides || {});
}

function useMemoryStore() {
  memory.rows = [];
  __setDeps({
    async insert(row) {
      const stored = { ...row };
      memory.rows.unshift(stored);
      return { ok: true, row: stored };
    },
    async update(id, patch) {
      const current = memory.rows.find((row) => row.id === id);
      if (!current) return { ok: false, error: new Error('not_found'), row: null };
      Object.assign(current, patch);
      return { ok: true, row: current };
    },
    async findById(id) {
      return { ok: true, row: memory.rows.find((row) => row.id === id) || null };
    },
    async list({ status } = {}) {
      const rows = memory.rows.filter((row) => !status || row.status === status);
      return { ok: true, rows: rows.slice().sort((a, b) => String(b.created_at).localeCompare(String(a.created_at))) };
    },
    async findPending(locationId, userId) {
      const row =
        memory.rows.find(
          (item) =>
            item.location_id === locationId &&
            item.user_id === userId &&
            item.status === 'pending_review'
        ) || null;
      return { ok: true, row };
    },
  });
  return memory;
}

function clipNote(value) {
  const text = String(value == null ? '' : value).trim();
  return text ? text.slice(0, NOTE_MAX) : '';
}

function toPublicRequest(row) {
  if (!row) return null;
  return {
    id: row.id,
    locationId: row.location_id,
    userId: row.user_id,
    userPhone: row.user_phone || '',
    note: row.note || '',
    adminNote: row.admin_note || '',
    status: row.status,
    statusLabel: requestStatusLabel(row.status),
    createdAt: row.created_at,
    reviewedAt: row.reviewed_at || null,
    reviewedBy: row.reviewed_by || null,
  };
}

function newRequestId() {
  return 'clm-' + crypto.randomUUID();
}

async function createClaimRequest({ locationId, userId, userPhone, note } = {}) {
  const locId = String(locationId || '').trim();
  const uid = String(userId || '').trim();
  if (!locId || !uid) return { ok: false, status: 400, error: 'Немає картки або користувача' };

  const pending = await deps.findPending(locId, uid);
  if (pending.missing) {
    return { ok: false, status: 503, error: 'Таблиця заявок відсутня. Виконайте міграцію 027_claim_requests.sql', missing: true };
  }
  if (!pending.ok) {
    return { ok: false, status: 500, error: pending.error?.message || 'Не вдалося перевірити заявки' };
  }
  if (pending.row) {
    return { ok: true, alreadyPending: true, request: toPublicRequest(pending.row) };
  }

  const row = {
    id: newRequestId(),
    location_id: locId.slice(0, 80),
    user_id: uid.slice(0, 64),
    user_phone: String(userPhone || '').trim().slice(0, 32),
    note: clipNote(note),
    admin_note: '',
    status: 'pending_review',
    created_at: new Date().toISOString(),
    reviewed_at: null,
    reviewed_by: null,
  };
  const inserted = await deps.insert(row);
  if (inserted.missing) {
    return { ok: false, status: 503, error: 'Таблиця заявок відсутня. Виконайте міграцію 027_claim_requests.sql', missing: true };
  }
  if (!inserted.ok) {
    return { ok: false, status: 500, error: inserted.error?.message || 'Не вдалося зберегти заявку' };
  }
  return { ok: true, request: toPublicRequest(inserted.row || row) };
}

async function listClaimRequests({ status } = {}) {
  const wanted = STATUSES.includes(status) ? status : '';
  const result = await deps.list({ status: wanted || undefined });
  if (result.missing) {
    return { ok: false, missing: true, requests: [], error: 'Таблиця заявок відсутня. Виконайте міграцію 027_claim_requests.sql' };
  }
  if (!result.ok) {
    return { ok: false, requests: [], error: result.error?.message || 'Не вдалося завантажити заявки' };
  }
  const requests = (result.rows || []).map(toPublicRequest).filter(Boolean);
  requests.sort((a, b) => {
    const rank = (s) => (s === 'pending_review' ? 0 : s === 'approved' ? 1 : 2);
    return rank(a.status) - rank(b.status) || String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
  });
  return {
    ok: true,
    requests,
    pendingCount: requests.filter((row) => row.status === 'pending_review').length,
  };
}

async function getClaimRequest(id) {
  const result = await deps.findById(String(id || '').trim());
  if (result.missing) return { ok: false, missing: true, request: null };
  if (!result.ok) return { ok: false, request: null, error: result.error?.message };
  if (!result.row) return { ok: false, status: 404, request: null, error: 'Заявку не знайдено' };
  return { ok: true, request: toPublicRequest(result.row), raw: result.row };
}

async function reviewClaimRequest(id, { status, adminUserId, adminNote, transfer } = {}) {
  if (!STATUSES.slice(1).includes(status)) {
    return { ok: false, status: 400, error: 'Невірний статус перевірки' };
  }
  const current = await getClaimRequest(id);
  if (!current.ok) return current;
  if (current.request.status !== 'pending_review') {
    return { ok: false, status: 409, error: 'Цю заявку вже розглянуто', request: current.request };
  }

  if (status === 'approved' && typeof transfer === 'function') {
    const transferred = await transfer(current.request);
    if (!transferred || transferred.ok === false) {
      return {
        ok: false,
        status: transferred?.status || 400,
        error: transferred?.error || 'Не вдалося передати картку',
        request: current.request,
      };
    }
  }

  const patch = {
    status,
    reviewed_at: new Date().toISOString(),
    reviewed_by: String(adminUserId || '').trim().slice(0, 64) || null,
  };
  if (adminNote != null) patch.admin_note = clipNote(adminNote);

  const updated = await deps.update(current.request.id, patch);
  if (!updated.ok) {
    return { ok: false, status: 500, error: updated.error?.message || 'Не вдалося оновити заявку' };
  }
  return { ok: true, request: toPublicRequest(updated.row) };
}

function pendingReviewMessage() {
  return 'Заявку надіслано, ми зателефонуємо на номер з картки і підтвердимо';
}

module.exports = {
  TABLE,
  STATUSES,
  pendingReviewMessage,
  createClaimRequest,
  listClaimRequests,
  getClaimRequest,
  reviewClaimRequest,
  toPublicRequest,
  requestStatusLabel,
  useMemoryStore,
  __setDeps,
};

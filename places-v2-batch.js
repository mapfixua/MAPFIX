'use strict';

const { classifyDedup } = require('./places-dedup.js');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const WAVE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const MAX_IDS = 500;
const MAX_BATCH = 500;

function normalizeCandidateWave(name) {
  const wave = String(name || '').trim();
  if (!wave) return '';
  if (/^[A-Za-z]$/.test(wave)) return wave.toUpperCase();
  return wave;
}

function isAllowedWaveName(name) {
  return WAVE_RE.test(String(name || ''));
}

function uniquePreserve(values) {
  const seen = new Set();
  const out = [];
  for (const value of values) {
    const key = String(value);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(value);
  }
  return out;
}

/**
 * Parse candidate IDs from a JSON array, comma list, or newline list.
 * Live import_candidates.id values are UUIDs; numeric tokens are kept only
 * when they look like UUIDs after trimming.
 */
function parseCandidateIds(input) {
  let tokens = [];
  if (Array.isArray(input)) {
    tokens = input;
  } else if (typeof input === 'string') {
    const text = input.trim();
    if (!text) return { ok: true, ids: [], invalid: [] };
    if (text.startsWith('[')) {
      try {
        const parsed = JSON.parse(text);
        if (!Array.isArray(parsed)) {
          return { ok: false, error: 'Список ID має бути JSON-масивом', ids: [], invalid: [] };
        }
        tokens = parsed;
      } catch (_) {
        return { ok: false, error: 'Не вдалося прочитати JSON-масив ID', ids: [], invalid: [] };
      }
    } else {
      tokens = text.split(/[\s,;]+/).filter(Boolean);
    }
  } else if (input == null) {
    return { ok: true, ids: [], invalid: [] };
  } else {
    return { ok: false, error: 'Список ID має бути масивом або текстом', ids: [], invalid: [] };
  }

  const ids = [];
  const invalid = [];
  for (const token of tokens) {
    const value = String(token == null ? '' : token).trim();
    if (!value) continue;
    if (UUID_RE.test(value)) ids.push(value.toLowerCase());
    else invalid.push(value);
  }
  const unique = uniquePreserve(ids);
  if (unique.length > MAX_IDS) {
    return { ok: false, error: `За один раз можна передати не більше ${MAX_IDS} ID`, ids: unique.slice(0, MAX_IDS), invalid };
  }
  return { ok: true, ids: unique, invalid };
}

function asStringArray(value) {
  if (Array.isArray(value)) return value.map((item) => String(item || '').trim()).filter(Boolean);
  if (typeof value === 'string' && value.trim()) return [value.trim()];
  return [];
}

function pick(row, keys) {
  for (const key of keys) {
    if (row[key] != null && row[key] !== '') return row[key];
  }
  return undefined;
}

function extractCandidateList(body) {
  if (Array.isArray(body)) return { wave: '', candidates: body };
  if (!body || typeof body !== 'object') return { wave: '', candidates: null };
  if (Array.isArray(body.candidates)) {
    return { wave: body.wave, candidates: body.candidates };
  }
  if (Array.isArray(body.items)) {
    return { wave: body.wave, candidates: body.items };
  }
  if (typeof body.json === 'string') {
    try {
      const parsed = JSON.parse(body.json);
      return extractCandidateList(
        Array.isArray(parsed) ? { wave: body.wave, candidates: parsed } : { ...parsed, wave: parsed.wave || body.wave }
      );
    } catch (_) {
      return { wave: body.wave, candidates: null, error: 'Не вдалося прочитати JSON кандидатів' };
    }
  }
  return { wave: body.wave, candidates: null };
}

function normalizeIncomingCandidate(raw, wave) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'рядок не є обʼєктом' };
  }
  const placeId = String(pick(raw, ['place_id', 'placeId', 'googlePlaceId', 'google_place_id']) || '').trim();
  const title = String(pick(raw, ['proposed_title', 'title', 'name']) || '').trim();
  const lat = Number(pick(raw, ['proposed_lat', 'lat']));
  const lng = Number(pick(raw, ['proposed_lng', 'lng']));
  if (!placeId) return { ok: false, error: 'немає place_id' };
  if (!title) return { ok: false, error: 'немає назви' };
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return { ok: false, error: 'немає координат' };

  const subcats = asStringArray(pick(raw, ['proposed_subcats', 'subcats', 'subcategories']));
  const services = asStringArray(pick(raw, ['proposed_services', 'services']));
  const payload = raw.raw_payload && typeof raw.raw_payload === 'object' ? raw.raw_payload : raw.rawPayload;
  return {
    ok: true,
    candidate: {
      place_id: placeId,
      wave,
      raw_payload: payload && typeof payload === 'object' ? payload : {},
      proposed_cat: pick(raw, ['proposed_cat', 'cat', 'category']) || null,
      proposed_subcats: subcats,
      proposed_services: services,
      proposed_title: title,
      proposed_phone: String(pick(raw, ['proposed_phone', 'phone']) || ''),
      proposed_address: String(pick(raw, ['proposed_address', 'address']) || ''),
      proposed_lat: lat,
      proposed_lng: lng,
      proposed_working_hours: String(pick(raw, ['proposed_working_hours', 'workingHours', 'working_hours']) || ''),
      classifier_confidence: raw.classifier_confidence ?? raw.classifierConfidence ?? null,
      classifier_reasoning: String(raw.classifier_reasoning || raw.classifierReasoning || ''),
      verification: raw.verification && typeof raw.verification === 'object' ? raw.verification : null,
      business_status: raw.business_status || raw.businessStatus || null,
      review_dates: Array.isArray(raw.review_dates) ? raw.review_dates : Array.isArray(raw.reviewDates) ? raw.reviewDates : [],
      last_review_at: raw.last_review_at || raw.lastReviewAt || null,
      status: 'pending',
      needs_review: Boolean(raw.needs_review || raw.needsReview),
      reject_reason: null,
    },
  };
}

function prepareCandidateBatch(rawCandidates, { wave, locations } = {}) {
  const normalizedWave = normalizeCandidateWave(wave);
  if (!normalizedWave || !isAllowedWaveName(normalizedWave)) {
    return { ok: false, error: 'Вкажіть назву хвилі латиницею, цифрами, крапкою, дефісом або підкресленням' };
  }
  const list = Array.isArray(rawCandidates) ? rawCandidates : [];
  if (!list.length) return { ok: false, error: 'Порожній список кандидатів' };
  if (list.length > MAX_BATCH) {
    return { ok: false, error: `За один раз можна завантажити не більше ${MAX_BATCH} кандидатів` };
  }

  const prepared = [];
  const invalid = [];
  const batch = [];
  const seenPlaces = new Set();

  list.forEach((raw, index) => {
    const normalized = normalizeIncomingCandidate(raw, normalizedWave);
    if (!normalized.ok) {
      invalid.push({ index, error: normalized.error });
      return;
    }
    const candidate = normalized.candidate;
    const placeKey = candidate.place_id.toLowerCase();
    if (seenPlaces.has(placeKey)) {
      candidate.dedup_status = `duplicate_of batch:${candidate.place_id}`;
      candidate.needs_review = true;
    } else {
      seenPlaces.add(placeKey);
      const dedup = classifyDedup(
        {
          placeId: candidate.place_id,
          googlePlaceId: candidate.place_id,
          title: candidate.proposed_title,
          phone: candidate.proposed_phone,
          lat: candidate.proposed_lat,
          lng: candidate.proposed_lng,
        },
        locations || [],
        { batch }
      );
      candidate.dedup_status = dedup.status;
      if (dedup.status !== 'new') candidate.needs_review = true;
    }
    candidate.status = 'pending';
    prepared.push(candidate);
    batch.push({
      id: `batch:${candidate.place_id}`,
      place_id: candidate.place_id,
      title: candidate.proposed_title,
      phone: candidate.proposed_phone,
      lat: candidate.proposed_lat,
      lng: candidate.proposed_lng,
    });
  });

  return { ok: true, wave: normalizedWave, candidates: prepared, invalid };
}

module.exports = {
  UUID_RE,
  MAX_IDS,
  MAX_BATCH,
  normalizeCandidateWave,
  isAllowedWaveName,
  parseCandidateIds,
  extractCandidateList,
  normalizeIncomingCandidate,
  prepareCandidateBatch,
};

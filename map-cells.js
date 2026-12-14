'use strict';

/**
 * Map squares for the public catalog. Same locations as /api/data, sliced
 * in memory. No Supabase query of its own.
 *
 * Cells are about 2.2 km by 2.1 km near Kyiv. The client asks for the cells
 * that cover the screen plus a margin, and loads the rest when the map moves.
 */

const LAT_STEP = 0.02;
const LNG_STEP = 0.03;
const CELL_RE = /^-?\d+_-?\d+$/;
const MAX_CELLS = 200;

function cellId(lat, lng) {
  const la = Number(lat);
  const ln = Number(lng);
  if (!Number.isFinite(la) || !Number.isFinite(ln)) return '';
  if (Math.abs(la) > 90 || Math.abs(ln) > 180) return '';
  return Math.floor(la / LAT_STEP) + '_' + Math.floor(ln / LNG_STEP);
}

function cellIdsForBounds(south, west, north, east) {
  let s = Number(south);
  let w = Number(west);
  let n = Number(north);
  let e = Number(east);
  if (![s, w, n, e].every(Number.isFinite)) return [];
  if (s > n) {
    const swap = s;
    s = n;
    n = swap;
  }
  if (w > e) {
    const swap = w;
    w = e;
    e = swap;
  }
  const i0 = Math.floor(s / LAT_STEP);
  const i1 = Math.floor(n / LAT_STEP);
  const j0 = Math.floor(w / LNG_STEP);
  const j1 = Math.floor(e / LNG_STEP);
  const rows = i1 - i0 + 1;
  const cols = j1 - j0 + 1;
  if (rows < 1 || cols < 1 || rows * cols > MAX_CELLS) return null;
  const ids = [];
  for (let i = i0; i <= i1; i += 1) {
    for (let j = j0; j <= j1; j += 1) ids.push(i + '_' + j);
  }
  return ids;
}

function parseCellIds(raw) {
  const ids = String(raw || '')
    .split(',')
    .map((part) => part.trim())
    .filter((part) => CELL_RE.test(part));
  return [...new Set(ids)].slice(0, MAX_CELLS);
}

/** Pin and list fields. Card text, views and claim method stay on the card request. */
function slimMapLocation(loc) {
  if (!loc || !loc.id) return null;
  const lat = Number(loc.lat);
  const lng = Number(loc.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const out = {
    id: String(loc.id),
    lat,
    lng,
    cat: loc.cat || '',
    title: loc.title || '',
    address: loc.address || '',
    phone: loc.phone || '',
    subcats: Array.isArray(loc.subcats) ? loc.subcats : [],
    openStatus: loc.openStatus || '',
    rating: Number(loc.rating) || 0,
    reviewsCount: Number(loc.reviewsCount) || 0,
  };
  if (loc.providerId) out.providerId = loc.providerId;
  if (loc.prices && typeof loc.prices === 'object' && !Array.isArray(loc.prices)) {
    const keys = Object.keys(loc.prices);
    if (keys.length) out.prices = loc.prices;
  }
  return out;
}

function locationsInCells(locations, ids) {
  const want = new Set(ids);
  const cells = {};
  for (const id of ids) cells[id] = [];
  for (const loc of locations || []) {
    const id = cellId(loc.lat, loc.lng);
    if (!want.has(id)) continue;
    const slim = slimMapLocation(loc);
    if (slim) cells[id].push(slim);
  }
  return cells;
}

module.exports = {
  LAT_STEP,
  LNG_STEP,
  CELL_RE,
  MAX_CELLS,
  cellId,
  cellIdsForBounds,
  parseCellIds,
  slimMapLocation,
  locationsInCells,
};

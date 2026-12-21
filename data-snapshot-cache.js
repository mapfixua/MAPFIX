'use strict';

// Shared catalog copy across Vercel instances in one region.
// Local node and tests keep working when the package is absent.

const PUBLIC_KEY = 'public-catalog-v1';
const LAST_GOOD_KEY = 'public-catalog-last-good-v1';
const TAG = 'mapfix-public';

function cacheApi() {
  try {
    const mod = require('@vercel/functions');
    if (!mod || typeof mod.getCache !== 'function') return null;
    return mod.getCache({ namespace: 'mapfix' });
  } catch (_) {
    return null;
  }
}

async function getPublicSnapshot() {
  const api = cacheApi();
  if (!api) return null;
  try {
    const value = await api.get(PUBLIC_KEY);
    if (!value || !Array.isArray(value.mockLocations)) return null;
    return value;
  } catch (_) {
    return null;
  }
}

async function setPublicSnapshot(value, ttlSec) {
  const api = cacheApi();
  if (!api || !value) return;
  try {
    await api.set(PUBLIC_KEY, value, {
      ttl: Math.max(60, Number(ttlSec) || 720),
      tags: [TAG],
      name: 'public-catalog',
    });
  } catch (_) {}
}

async function getLastGoodSnapshot() {
  const api = cacheApi();
  if (!api) return null;
  try {
    const value = await api.get(LAST_GOOD_KEY);
    if (!value || !Array.isArray(value.mockLocations) || !value.mockLocations.length) return null;
    return value;
  } catch (_) {
    return null;
  }
}

async function setLastGoodSnapshot(value) {
  const api = cacheApi();
  if (!api || !value || !Array.isArray(value.mockLocations) || !value.mockLocations.length) return;
  try {
    await api.set(LAST_GOOD_KEY, value, {
      ttl: 7 * 24 * 60 * 60,
      tags: [TAG],
      name: 'public-catalog-last-good',
    });
  } catch (_) {}
}

async function getCardSnapshot(id) {
  const api = cacheApi();
  if (!api || !id) return null;
  try {
    const value = await api.get(`card:${id}`);
    if (!value || !value.id) return null;
    return value;
  } catch (_) {
    return null;
  }
}

async function setCardSnapshot(id, value, ttlSec) {
  const api = cacheApi();
  if (!api || !id || !value) return;
  try {
    await api.set(`card:${id}`, value, {
      ttl: Math.max(60, Number(ttlSec) || 720),
      tags: [TAG],
      name: 'location-card',
    });
  } catch (_) {}
}

async function dropPublicSnapshot() {
  const api = cacheApi();
  if (!api) return;
  try {
    if (typeof api.delete === 'function') await api.delete(PUBLIC_KEY);
  } catch (_) {}
}

async function getNamed(key) {
  const api = cacheApi();
  if (!api || !key) return null;
  try {
    return await api.get(key);
  } catch (_) {
    return null;
  }
}

async function setNamed(key, value, ttlSec) {
  const api = cacheApi();
  if (!api || !key || value == null) return;
  try {
    await api.set(key, value, {
      ttl: Math.max(60, Number(ttlSec) || 720),
      tags: [TAG],
      name: key,
    });
  } catch (_) {}
}

async function dropCardSnapshots() {
  const api = cacheApi();
  if (!api) return;
  try {
    if (typeof api.expireTag === 'function') await api.expireTag(TAG);
  } catch (_) {}
}

module.exports = {
  getPublicSnapshot,
  setPublicSnapshot,
  getLastGoodSnapshot,
  setLastGoodSnapshot,
  getCardSnapshot,
  setCardSnapshot,
  dropPublicSnapshot,
  dropCardSnapshots,
  getNamed,
  setNamed,
};

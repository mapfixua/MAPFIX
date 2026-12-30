'use strict';

const { supabaseClient } = require('./supabaseClient.js');

const CATALOG_TABLE = process.env.SUPABASE_CATALOG_TABLE || 'catalog_snapshots';
const CATALOG_ROW_ID = 'master';

async function fetchCatalogFromSupabase() {
  const { data, error } = await supabaseClient
    .from(CATALOG_TABLE)
    .select('master_catalog, updated_at')
    .eq('id', CATALOG_ROW_ID)
    .maybeSingle();

  if (error) {
    if (
      String(error.message).includes('Could not find the table') ||
      error.code === '42P01' ||
      error.code === 'PGRST205'
    ) {
      return { ok: false, missing: true, catalog: null, error };
    }
    return { ok: false, catalog: null, error };
  }

  const catalog = data?.master_catalog;
  if (!catalog || typeof catalog !== 'object' || Array.isArray(catalog)) {
    return { ok: true, empty: true, catalog: null };
  }

  return { ok: true, catalog, updatedAt: data.updated_at || null };
}

async function upsertCatalogToSupabase(masterCatalog) {
  if (!masterCatalog || typeof masterCatalog !== 'object') {
    return { ok: false, error: new Error('masterCatalog is required') };
  }

  const row = {
    id: CATALOG_ROW_ID,
    master_catalog: masterCatalog,
    updated_at: new Date().toISOString(),
  };

  const { error } = await supabaseClient.from(CATALOG_TABLE).upsert(row, { onConflict: 'id' });
  if (error) {
    if (
      String(error.message).includes('Could not find the table') ||
      error.code === '42P01' ||
      error.code === 'PGRST205'
    ) {
      return { ok: false, missing: true, error };
    }
    return { ok: false, error };
  }
  return { ok: true };
}

const DEPRECATED_SUBCAT_NAMES = {
  'beauty.barber': new Set(['Чоловічий зал / Барбершоп']),
  'beauty.hair': new Set(['Жіночий зал (Волосся)']),
};

/**
 * Base (data.json) + overlay (Supabase). Overlay wins on same service names;
 * seeded categories/subcats/services from base remain available after deploys.
 * Deprecated canonical subcategory names from old snapshots yield to base names
 * while custom admin edits remain untouched.
 */
function mergeCatalog(base, overlay) {
  const result = {};
  const baseObj = base && typeof base === 'object' ? base : {};
  const overObj = overlay && typeof overlay === 'object' ? overlay : {};

  function mergeSubcats(catKey, baseSubs, overSubs) {
    const out = { ...(baseSubs || {}) };
    for (const [subKey, oSub] of Object.entries(overSubs || {})) {
      const bSub = out[subKey];
      if (!bSub) {
        out[subKey] = oSub;
        continue;
      }
      const byName = new Map();
      (Array.isArray(bSub.items) ? bSub.items : []).forEach((item) => {
        if (item?.name) byName.set(String(item.name).toLowerCase(), item);
      });
      (Array.isArray(oSub.items) ? oSub.items : []).forEach((item) => {
        if (item?.name) byName.set(String(item.name).toLowerCase(), item);
      });
      const deprecated = DEPRECATED_SUBCAT_NAMES[`${catKey}.${subKey}`];
      const oName = String(oSub.name || '').trim();
      const resolvedName =
        !oName || (deprecated && deprecated.has(oName) && bSub.name)
          ? bSub.name
          : oSub.name;
      out[subKey] = {
        ...bSub,
        ...oSub,
        name: resolvedName,
        tags: [...new Set([...(bSub.tags || []), ...(oSub.tags || [])])],
        items: [...byName.values()],
      };
    }
    return out;
  }

  for (const key of new Set([...Object.keys(baseObj), ...Object.keys(overObj)])) {
    const b = baseObj[key];
    const o = overObj[key];
    if (!o) {
      result[key] = b;
      continue;
    }
    if (!b) {
      result[key] = o;
      continue;
    }
    result[key] = {
      ...b,
      ...o,
      name: o.name || b.name,
      icon: o.icon || b.icon,
      subcats: mergeSubcats(key, b.subcats, o.subcats),
    };
  }
  return result;
}

/**
 * Drop empty admin stubs that duplicate the seeded medical category
 * (e.g. typo key «медичі_та_оздоровчі_послуги» with no subcats).
 */
function pruneStaleEmptyCategories(catalog) {
  if (!catalog || typeof catalog !== 'object') return catalog;
  const medicalSubs = catalog.medical?.subcats;
  const medicalReady =
    medicalSubs && typeof medicalSubs === 'object' && Object.keys(medicalSubs).length > 0;
  if (!medicalReady) return catalog;

  for (const key of Object.keys(catalog)) {
    if (key === 'medical') continue;
    const cat = catalog[key];
    const subs = cat?.subcats && typeof cat.subcats === 'object' ? Object.keys(cat.subcats) : [];
    if (subs.length > 0) continue;
    const name = String(cat?.name || '')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, '');
    if (name.includes('медич') && name.includes('оздоров')) {
      delete catalog[key];
    }
  }
  return catalog;
}

module.exports = {
  CATALOG_TABLE,
  fetchCatalogFromSupabase,
  upsertCatalogToSupabase,
  mergeCatalog,
  pruneStaleEmptyCategories,
};

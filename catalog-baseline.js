'use strict';

/**
 * Canonical catalog lock: 14 categories, every subcategory, every service name.
 * Source of truth for the committed snapshot is data.json → masterCatalog.
 * Live / merged catalogs may add extra admin subcategories or services;
 * they must still contain every baseline entry.
 */

const fs = require('fs');
const path = require('path');

const BASELINE_FILE = path.join(__dirname, 'catalog-baseline.json');

function normalizeServiceName(name) {
  return String(name || '').trim().toLowerCase();
}

function extractCatalogContract(masterCatalog) {
  const categories = {};
  const catalog = masterCatalog && typeof masterCatalog === 'object' ? masterCatalog : {};

  for (const [catKey, cat] of Object.entries(catalog)) {
    const subcats = {};
    const liveSubs = cat && cat.subcats && typeof cat.subcats === 'object' ? cat.subcats : {};
    for (const [subKey, sub] of Object.entries(liveSubs)) {
      const items = (Array.isArray(sub?.items) ? sub.items : [])
        .map((item) => String(item?.name || '').trim())
        .filter(Boolean);
      subcats[subKey] = { items };
    }
    categories[catKey] = { subcats };
  }

  return { categories };
}

function catalogContractStats(contract) {
  let categories = 0;
  let subcategories = 0;
  let items = 0;
  const cats = contract?.categories && typeof contract.categories === 'object' ? contract.categories : {};
  for (const cat of Object.values(cats)) {
    categories += 1;
    for (const sub of Object.values(cat?.subcats || {})) {
      subcategories += 1;
      items += Array.isArray(sub?.items) ? sub.items.length : 0;
    }
  }
  return { categories, subcategories, items };
}

function loadCatalogBaseline() {
  return JSON.parse(fs.readFileSync(BASELINE_FILE, 'utf8'));
}

function findMissingCatalogEntries(masterCatalog, baseline) {
  const missingCategories = [];
  const missingSubcategories = [];
  const missingItems = [];
  const catalog = masterCatalog && typeof masterCatalog === 'object' ? masterCatalog : {};
  const baseCats = baseline?.categories && typeof baseline.categories === 'object' ? baseline.categories : {};

  for (const [catKey, baseCat] of Object.entries(baseCats)) {
    const liveCat = catalog[catKey];
    if (!liveCat || typeof liveCat !== 'object') {
      missingCategories.push(catKey);
      continue;
    }

    const liveSubs = liveCat.subcats && typeof liveCat.subcats === 'object' ? liveCat.subcats : {};
    for (const [subKey, baseSub] of Object.entries(baseCat?.subcats || {})) {
      const liveSub = liveSubs[subKey];
      if (!liveSub || typeof liveSub !== 'object') {
        missingSubcategories.push(`${catKey}.${subKey}`);
        continue;
      }

      const liveNames = new Set(
        (Array.isArray(liveSub.items) ? liveSub.items : [])
          .map((item) => normalizeServiceName(item?.name))
          .filter(Boolean)
      );
      for (const itemName of baseSub?.items || []) {
        if (!liveNames.has(normalizeServiceName(itemName))) {
          missingItems.push(`${catKey}.${subKey}: ${itemName}`);
        }
      }
    }
  }

  return { missingCategories, missingSubcategories, missingItems };
}

function formatMissingCatalogMessage(missing) {
  const parts = [];
  if (missing.missingCategories.length) {
    parts.push(`categories: ${missing.missingCategories.join(', ')}`);
  }
  if (missing.missingSubcategories.length) {
    parts.push(`subcategories: ${missing.missingSubcategories.join(', ')}`);
  }
  if (missing.missingItems.length) {
    parts.push(`services: ${missing.missingItems.join('; ')}`);
  }
  return parts.length ? `catalog missing ${parts.join(' | ')}` : '';
}

function catalogHasBaseline(masterCatalog, baseline) {
  const missing = findMissingCatalogEntries(masterCatalog, baseline);
  const message = formatMissingCatalogMessage(missing);
  return { ok: !message, missing, message };
}

function seedCatalogMatchesBaseline(masterCatalog, baseline) {
  const extracted = extractCatalogContract(masterCatalog);
  const expected = { categories: baseline.categories || {} };
  return JSON.stringify(extracted) === JSON.stringify(expected);
}

module.exports = {
  BASELINE_FILE,
  normalizeServiceName,
  extractCatalogContract,
  catalogContractStats,
  loadCatalogBaseline,
  findMissingCatalogEntries,
  formatMissingCatalogMessage,
  catalogHasBaseline,
  seedCatalogMatchesBaseline,
};

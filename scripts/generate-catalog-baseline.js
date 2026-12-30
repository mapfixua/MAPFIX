'use strict';

/**
 * Rebuild catalog-baseline.json from the current data.json masterCatalog.
 * Run after an intentional catalog change that adds, removes, or renames
 * a category, subcategory, or service name.
 */

const fs = require('fs');
const path = require('path');
const { loadMasterCatalog } = require('../catalog-data.js');
const {
  BASELINE_FILE,
  extractCatalogContract,
  catalogContractStats,
} = require('../catalog-baseline.js');

const contract = extractCatalogContract(loadMasterCatalog());
const stats = catalogContractStats(contract);
const baseline = {
  version: 1,
  generatedFrom: 'data.json masterCatalog',
  stats,
  categories: contract.categories,
};

fs.writeFileSync(BASELINE_FILE, `${JSON.stringify(baseline, null, 2)}\n`);
console.log(
  `Wrote ${path.relative(path.join(__dirname, '..'), BASELINE_FILE)}: ` +
    `${stats.categories} categories, ${stats.subcategories} subcategories, ${stats.items} services`
);

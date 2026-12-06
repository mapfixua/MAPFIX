'use strict';

const DEFAULT_LIMITS = {
  // High enough for a price list and the catalog. The cap only stops a
  // single huge field; photo and Excel routes have a separate, larger one.
  maxString: 20_000,
  maxArray: 500,
  maxKeys: 400,
  maxDepth: 8,
};

const LARGE_BODY = /\/photos|\/import\/excel|\/prices\/import|import-places|import-city|import-telegram|places-v2|import-google/;

function limitsFor(path) {
  if (LARGE_BODY.test(String(path || ''))) {
    return { maxString: 6_000_000, maxArray: 2000, maxKeys: 80, maxDepth: 8 };
  }
  return DEFAULT_LIMITS;
}

function sanitizeValue(value, depth, limits) {
  if (value == null) return value;
  if (typeof value === 'string') {
    const clean = value.replace(/\u0000/g, '');
    return clean.length > limits.maxString ? clean.slice(0, limits.maxString) : clean;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === 'boolean') return value;
  if (depth >= limits.maxDepth) return null;
  if (Array.isArray(value)) {
    return value.slice(0, limits.maxArray).map((item) => sanitizeValue(item, depth + 1, limits));
  }
  if (typeof value === 'object') {
    const out = {};
    const keys = Object.keys(value).slice(0, limits.maxKeys);
    for (const key of keys) {
      if (key === '__proto__' || key === 'prototype' || key === 'constructor') continue;
      out[key] = sanitizeValue(value[key], depth + 1, limits);
    }
    return out;
  }
  return null;
}

function sanitizeApiBody(req, _res, next) {
  if (req.body && typeof req.body === 'object') {
    req.body = sanitizeValue(req.body, 0, limitsFor(req.path));
  }
  next();
}

module.exports = { sanitizeApiBody, sanitizeValue, limitsFor, DEFAULT_LIMITS };

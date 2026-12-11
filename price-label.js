'use strict';

/**
 * Canonical stored price label. A single amount stays "1 200 грн" / "від 500 грн".
 * An explicit range stays "від 400 до 700 грн" so the master editor can save it.
 */

function groupDigits(raw) {
  const digits = String(raw || '').replace(/\s/g, '');
  if (!/^\d+$/.test(digits)) return '';
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
}

function formatStoredPrice(price) {
  const p = String(price || '').trim();
  if (!/\d/.test(p)) {
    throw new Error('INVALID_PRICE');
  }
  if (/уточн/i.test(p) || /домовлен/i.test(p)) return p;
  const normalized = p.replace(/\s+/g, ' ');
  const range = normalized.match(/^від\s+(\d[\d ]*)\s+до\s+(\d[\d ]*)(?:\s*грн\.?)?$/i);
  if (range) {
    const from = groupDigits(range[1]);
    const to = groupDigits(range[2]);
    if (from && to) return `від ${from} до ${to} грн`;
  }
  const digits = p.replace(/\s/g, '').match(/(\d+)/);
  if (!digits) return p;
  const formatted = digits[1].replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  const prefix = /^від\s*/i.test(p) ? 'від ' : '';
  return `${prefix}${formatted} грн`;
}

module.exports = { formatStoredPrice };

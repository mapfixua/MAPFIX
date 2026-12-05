'use strict';

/**
 * How complete a master's card is. Seven equal parts: name, services, prices,
 * schedule, phone, photo, description. Same rules as the admin SQL report in
 * /workspace/mapfix-video-notes (claimed cards with gaps).
 */

const SITE_ICON_RE = /(icon-512|icon-192|apple-touch-icon|favicon)/i;
const DESCRIPTION_MIN = 40;

const FIELDS = [
  { key: 'name', label: 'назва', add: 'назву' },
  { key: 'services', label: 'послуги', add: 'послуги' },
  { key: 'prices', label: 'ціни', add: 'ціни на послуги' },
  { key: 'schedule', label: 'графік', add: 'графік роботи' },
  { key: 'phone', label: 'телефон', add: 'телефон' },
  { key: 'photo', label: 'фото', add: 'фото' },
  { key: 'description', label: 'опис', add: 'опис' },
];

function hasDigit(value) {
  return /\d/.test(String(value == null ? '' : value));
}

function objectEntries(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? Object.entries(value) : [];
}

function hasServices(loc) {
  const subs = Array.isArray(loc?.subcats) ? loc.subcats.filter(Boolean) : [];
  if (subs.length) return true;
  const custom = loc?.customSubcats;
  if (Array.isArray(custom) ? custom.length : objectEntries(custom).length) return true;
  return objectEntries(loc?.prices).length > 0;
}

function hasPrices(loc) {
  return objectEntries(loc?.prices).some(([, price]) => hasDigit(price));
}

function hasSchedule(loc) {
  if (objectEntries(loc?.schedule).some(([, hours]) => hasDigit(hours))) return true;
  return hasDigit(loc?.workingHours);
}

function hasPhone(loc) {
  return String(loc?.phone || '').replace(/\D/g, '').length >= 9;
}

function hasPhoto(loc) {
  const photos = Array.isArray(loc?.photos) ? loc.photos : [];
  return photos.some((p) => {
    const url = String((p && typeof p === 'object' ? p.url : p) || '').trim();
    return url && !SITE_ICON_RE.test(url);
  });
}

function hasDescription(loc) {
  return String(loc?.text || '').trim().length >= DESCRIPTION_MIN;
}

function cardCompleteness(loc) {
  const checks = {
    name: Boolean(String(loc?.title || '').trim()),
    services: hasServices(loc),
    prices: hasPrices(loc),
    schedule: hasSchedule(loc),
    phone: hasPhone(loc),
    photo: hasPhoto(loc),
    description: hasDescription(loc),
  };
  const done = FIELDS.filter((f) => checks[f.key]).length;
  const percent = Math.round((done / FIELDS.length) * 100);
  const missing = FIELDS.filter((f) => !checks[f.key]);
  return {
    percent,
    done,
    total: FIELDS.length,
    checks,
    missing: missing.map((f) => f.key),
    missingLabels: missing.map((f) => f.label),
    hint: completenessHint(percent, missing),
  };
}

function completenessHint(percent, missing) {
  if (!missing.length) return 'Картка заповнена на 100%. Клієнти бачать усе, що потрібно.';
  const list = missing.map((f) => f.add);
  const tail = list.length > 1 ? `${list.slice(0, -1).join(', ')} і ${list[list.length - 1]}` : list[0];
  return `Картка заповнена на ${percent}%. Додайте ${tail}, щоб клієнти частіше дзвонили.`;
}

module.exports = { FIELDS, DESCRIPTION_MIN, cardCompleteness, completenessHint };

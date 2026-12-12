'use strict';

/**
 * Owner-invite block for unclaimed cards, plus claim-funnel helpers.
 * Thresholds and Ukrainian copy live here so tests can cover them
 * without a database. Counts are never invented by this module.
 */

const WINDOW_DAYS = 30;
const VIEWS_SHOW_FROM = 10;
const CALLS_SHOW_FROM = 50;
const STATS_CACHE_MS = 15 * 60 * 1000;

const FUNNEL_STEPS = [
  { key: 'card_view', type: 'view', label: 'Перегляди карток' },
  { key: 'claim_cta_click', type: 'claim_cta_click', label: 'Натискання «Забрати картку»' },
  { key: 'claim_registration_started', type: 'claim_registration_started', label: 'Початок реєстрації' },
  { key: 'claim_registration_completed', type: 'claim_registration_completed', label: 'Завершена реєстрація' },
  { key: 'claim_submitted', type: 'claim_submitted', label: 'Надіслані заявки' },
  { key: 'claim_success', type: 'claim_success', label: 'Картку забрано' },
];

const CLAIM_TELEGRAM_TYPES = ['claim_tg_start', 'claim_tg_contact'];
const CLAIM_FUNNEL_TYPES = [...FUNNEL_STEPS.map((step) => step.type), ...CLAIM_TELEGRAM_TYPES];

const REQUEST_STATUS_LABELS = {
  pending_review: 'очікує перевірки',
  approved: 'підтверджено',
  rejected: 'відхилено',
};

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeHtmlAttr(value) {
  return escapeHtml(value).replace(/`/g, '&#96;');
}

function wholeCount(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.trunc(n);
}

/** Ukrainian count + "раз/рази/разів". */
function ukTimes(value) {
  const abs = wholeCount(value);
  const mod10 = abs % 10;
  const mod100 = abs % 100;
  if (mod10 === 1 && mod100 !== 11) return `${abs} раз`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${abs} рази`;
  return `${abs} разів`;
}

function requestStatusLabel(status) {
  return REQUEST_STATUS_LABELS[status] || REQUEST_STATUS_LABELS.pending_review;
}

function cardClaimRegisterHref(loc) {
  const id = String(loc?.id || '').trim();
  const next = id ? `/p/${encodeURIComponent(id)}?claim=1` : '/';
  const params = new URLSearchParams({
    role: 'provider',
    utm_source: 'card_cta',
    next,
  });
  const phone = String(loc?.phonePrefill || '').trim();
  if (phone) params.set('phone', phone.slice(0, 32));
  const title = String(loc?.title || '').trim().slice(0, 120);
  if (title) params.set('title', title);
  return `/register.html?${params.toString()}`;
}

function locationIdFromClaimNext(nextRaw) {
  const next = String(nextRaw || '').trim();
  const match = next.match(/^\/p\/([^/?#]+)/);
  if (!match) return '';
  try {
    return decodeURIComponent(match[1]).trim();
  } catch (_) {
    return match[1].trim();
  }
}

/**
 * Build the public invite payload for one card.
 * Claimed cards never get a block or numbers.
 * <10 views: title only, no numbers.
 * 10–49: views only.
 * 50+: views and call clicks as a separate number, including 0.
 * Call clicks are never labeled as clients or leads.
 */
function buildClaimInvite({ claimed, views, calls } = {}) {
  if (claimed) {
    return {
      show: false,
      showViews: false,
      showCalls: false,
      views: 0,
      calls: 0,
      title: '',
      stats: [],
      benefits: [],
      note: '',
      cta: '',
      sub: '',
    };
  }
  const viewCount = wholeCount(views);
  const callCount = wholeCount(calls);
  const showViews = viewCount >= VIEWS_SHOW_FROM;
  const showCalls = viewCount >= CALLS_SHOW_FROM;
  const title = showViews ? 'Ваш бізнес уже на MapFix' : 'Ваш бізнес уже представлений на MapFix';
  const stats = [];
  if (showViews) {
    stats.push({
      key: 'views',
      label: 'Перегляди картки за 30 днів',
      value: viewCount,
      text: `За 30 днів картку переглянули ${ukTimes(viewCount)}`,
    });
  }
  if (showCalls) {
    stats.push({
      key: 'calls',
      label: 'Натискання «Подзвонити» за 30 днів',
      value: callCount,
      text: `Кнопку «Подзвонити» натиснули ${ukTimes(callCount)}`,
    });
  }
  return {
    show: true,
    showViews,
    showCalls,
    views: viewCount,
    calls: callCount,
    title,
    stats,
    benefits: ['Редагувати інформацію й контакти', 'Додавати фото та послуги'],
    note: 'Без абонплати та комісій за дзвінки',
    cta: 'Забрати картку',
    sub: 'Безкоштовно. Підтвердження дзвінком або кодом у Telegram',
  };
}

function claimTelegramHref(loc) {
  const id = String(loc?.id || '').trim();
  return id ? `/api/locations/${encodeURIComponent(id)}/claim-telegram` : '';
}

function claimTelegramCtaHtml(loc) {
  const id = escapeHtmlAttr(String(loc?.id || ''));
  const href = escapeHtmlAttr(claimTelegramHref(loc));
  return `<a class="card-nearby-btn card-claim-btn-tg" href="${href}" data-claim-tg="1" data-location-id="${id}">Забрати через Telegram</a>`;
}

function claimCtaControlsHtml(loc, invite) {
  const href = escapeHtmlAttr(cardClaimRegisterHref(loc));
  const id = escapeHtmlAttr(String(loc?.id || ''));
  const cta = escapeHtml(invite.cta);
  const sub = escapeHtml(invite.sub);
  return `<div class="card-nearby-cta card-claim-cta">
    <a class="card-nearby-btn card-claim-btn" href="${href}" data-claim-cta="1" data-location-id="${id}">${cta}</a>
    ${claimTelegramCtaHtml(loc)}
  </div>
  <p class="card-claim-sub">${sub}</p>`;
}

function claimDesktopDockHtml(loc) {
  if (!loc || loc.providerId) return '';
  const href = escapeHtmlAttr(cardClaimRegisterHref(loc));
  const id = escapeHtmlAttr(String(loc?.id || ''));
  const action = escapeHtmlAttr(claimTelegramHref(loc));
  return `<div class="card-claim-dock-inner">
    <p class="card-claim-dock-label">Це ваш бізнес?</p>
    <div class="card-claim-dock-actions">
      <a class="card-nearby-btn card-claim-btn card-claim-dock-btn" href="${href}" data-claim-cta="1" data-location-id="${id}">Забрати картку</a>
      <a class="card-nearby-btn card-claim-btn-tg card-claim-dock-btn-tg" href="${action}" data-claim-tg="1" data-location-id="${id}">Забрати через Telegram</a>
    </div>
    <p class="card-claim-result card-claim-dock-result" data-claim-result hidden></p>
  </div>`;
}

function claimInviteBlockHtml(loc, invite) {
  if (!invite || !invite.show || loc?.providerId) return '';
  const stats = (invite.stats || [])
    .map((row) => `<p class="card-claim-stat">${escapeHtml(row.text)}</p>`)
    .join('');
  const benefits = (invite.benefits || [])
    .map((item) => `<li>${escapeHtml(item)}</li>`)
    .join('');
  return `<div class="card-claim-invite" data-claim-invite="1">
    <p class="card-claim-title">${escapeHtml(invite.title)}</p>
    ${stats}
    <ul class="card-claim-benefits">${benefits}</ul>
    <p class="card-claim-note">${escapeHtml(invite.note)}</p>
    ${claimCtaControlsHtml(loc, invite)}
  </div>`;
}

function cardNearbyCtaHtml(loc, invite) {
  const links = [
    { href: '/kyiv/beauty/hair', label: 'Перукар' },
    { href: '/kyiv/beauty/nails', label: 'Манікюр' },
    { href: '/kyiv/repair', label: 'Ремонт' },
  ]
    .map(
      (row) =>
        `<li><a href="${escapeHtmlAttr(row.href)}">${escapeHtml(row.label)}</a></li>`
    )
    .join('');
  const claim = loc?.providerId ? '' : claimInviteBlockHtml(loc, invite || buildClaimInvite({ claimed: false, views: 0, calls: 0 }));
  return `<section class="card-nearby" aria-label="Шукаєте майстра поруч?">
  <h2>Шукаєте майстра поруч?</h2>
  <ul class="card-nearby-links">${links}</ul>
  ${claim}
</section>`;
}

function funnelFromCounts(raw = {}) {
  const counts = {
    view: wholeCount(raw.view ?? raw.card_view),
    claim_cta_click: wholeCount(raw.claim_cta_click),
    claim_registration_started: wholeCount(raw.claim_registration_started),
    claim_registration_completed: wholeCount(raw.claim_registration_completed),
    claim_submitted: wholeCount(raw.claim_submitted),
    claim_success: wholeCount(raw.claim_success),
    claim_tg_start: wholeCount(raw.claim_tg_start),
    claim_tg_contact: wholeCount(raw.claim_tg_contact),
  };
  const claimed = wholeCount(raw.claimed);
  const total = wholeCount(raw.total);
  const steps = FUNNEL_STEPS.map((step, index) => {
    const count = counts[step.type] || 0;
    const prev = index === 0 ? null : counts[FUNNEL_STEPS[index - 1].type] || 0;
    let dropOff = null;
    let dropOffRate = null;
    let conversionFromPrev = null;
    if (index > 0) {
      dropOff = Math.max(0, prev - count);
      dropOffRate = prev > 0 ? Math.round((dropOff / prev) * 1000) / 10 : null;
      conversionFromPrev = prev > 0 ? Math.round((count / prev) * 1000) / 10 : null;
    }
    return {
      key: step.key,
      type: step.type,
      label: step.label,
      count,
      dropOff,
      dropOffRate,
      conversionFromPrev,
    };
  });
  const cta = counts.claim_cta_click;
  const views = counts.view;
  return {
    steps,
    claimed,
    total,
    unclaimed: Math.max(0, total - claimed),
    claimedShare: total > 0 ? Math.round((claimed / total) * 1000) / 10 : 0,
    ctaConversion: cta > 0 ? Math.round((counts.claim_success / cta) * 1000) / 10 : null,
    viewConversion: views > 0 ? Math.round((counts.claim_success / views) * 1000) / 10 : null,
    telegramSteps: [
      { key: 'claim_tg_start', type: 'claim_tg_start', label: 'Старт у Telegram', count: counts.claim_tg_start },
      { key: 'claim_tg_contact', type: 'claim_tg_contact', label: 'Поділилися номером у Telegram', count: counts.claim_tg_contact },
    ],
  };
}

function createInviteStats({ countLocationEvents, ttlMs = STATS_CACHE_MS } = {}) {
  const cache = new Map();

  async function countsFor(locationId) {
    const id = String(locationId || '').trim();
    if (!id) return { views: 0, calls: 0, available: false };
    const hit = cache.get(id);
    const now = Date.now();
    if (hit && now - hit.at < ttlMs) return hit.counts;
    if (typeof countLocationEvents !== 'function') {
      return { views: 0, calls: 0, available: false };
    }
    try {
      const raw = await countLocationEvents(id);
      const available = raw && raw.available !== false;
      const counts = {
        views: available ? wholeCount(raw.views) : 0,
        calls: available ? wholeCount(raw.calls) : 0,
        available: Boolean(available),
      };
      cache.set(id, { at: now, counts });
      return counts;
    } catch (_) {
      return { views: 0, calls: 0, available: false };
    }
  }

  async function inviteFor(loc) {
    if (!loc || loc.providerId) return buildClaimInvite({ claimed: true });
    const counts = await countsFor(loc.id);
    return buildClaimInvite({
      claimed: false,
      views: counts.available ? counts.views : 0,
      calls: counts.available ? counts.calls : 0,
    });
  }

  return {
    countsFor,
    inviteFor,
    clearCache() {
      cache.clear();
    },
  };
}

module.exports = {
  WINDOW_DAYS,
  VIEWS_SHOW_FROM,
  CALLS_SHOW_FROM,
  STATS_CACHE_MS,
  FUNNEL_STEPS,
  CLAIM_FUNNEL_TYPES,
  CLAIM_TELEGRAM_TYPES,
  REQUEST_STATUS_LABELS,
  escapeHtml,
  escapeHtmlAttr,
  wholeCount,
  ukTimes,
  requestStatusLabel,
  cardClaimRegisterHref,
  locationIdFromClaimNext,
  buildClaimInvite,
  claimDesktopDockHtml,
  claimInviteBlockHtml,
  claimCtaControlsHtml,
  claimTelegramCtaHtml,
  cardNearbyCtaHtml,
  funnelFromCounts,
  createInviteStats,
};

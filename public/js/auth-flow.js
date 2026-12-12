'use strict';

/**
 * Pure helpers for login, registration and claim signup.
 * No network. Safe to load in the browser and from node tests.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.MapfixAuthFlow = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const CYR_TO_LAT = {
    а: 'a',
    б: 'b',
    в: 'v',
    г: 'h',
    ґ: 'g',
    д: 'd',
    е: 'e',
    є: 'ie',
    ж: 'zh',
    з: 'z',
    и: 'y',
    і: 'i',
    ї: 'i',
    й: 'i',
    к: 'k',
    л: 'l',
    м: 'm',
    н: 'n',
    о: 'o',
    п: 'p',
    р: 'r',
    с: 's',
    т: 't',
    у: 'u',
    ф: 'f',
    х: 'kh',
    ц: 'ts',
    ч: 'ch',
    ш: 'sh',
    щ: 'shch',
    ь: '',
    ю: 'iu',
    я: 'ia',
    ы: 'y',
    э: 'e',
    ъ: '',
    ё: 'e',
  };

  const CLAIM_SENT_MESSAGE =
    'Заявку надіслано, ми зв’яжемося для підтвердження на номер із картки';
  const WEBVIEW_HINT =
    'Вхід через Google у вбудованому вікні не працює. Увійдіть логіном і паролем або відкрийте сторінку в Chrome чи Safari.';
  const ALREADY_IN_TITLE = 'Ви вже увійшли';
  const LOGIN_HINT =
    'Логін лише латиницею: a–z, цифри, . _ - (наприклад, orenda_kvartyra).';

  function safeNextPath(nextRaw) {
    try {
      const next = String(nextRaw || '').trim();
      if (!next.startsWith('/') || next.startsWith('//') || next.includes('\\')) return '';
      if (next.includes('://')) return '';
      return next.slice(0, 300);
    } catch (_) {
      return '';
    }
  }

  /** Any safe same-origin next wins, including /p/<id>?claim=1. */
  function loginRedirectHref(nextRaw, role) {
    const next = safeNextPath(nextRaw);
    if (next) return next;
    if (role === 'admin' || role === 'provider') return '/admin';
    if (role === 'client') return '/client';
    return '/';
  }

  /**
   * New OAuth users stay providers when registration asked for that role
   * or the return path is a claim. Never elevate to admin.
   * companyName is not required for the role itself.
   */
  function oauthSignupRole({ role, next } = {}) {
    const requested = String(role || '').trim();
    const nextPath = safeNextPath(next);
    if (requested === 'provider' || nextPath.includes('claim=1')) return 'provider';
    return 'client';
  }

  function isInAppWebView(ua) {
    return /FBAN|FBAV|Instagram|Telegram/i.test(String(ua || ''));
  }

  function readParam(source, key) {
    if (!source) return '';
    if (typeof source.get === 'function') return String(source.get(key) || '');
    if (typeof source === 'object') return String(source[key] || '');
    return '';
  }

  function suggestLogin(raw) {
    let out = '';
    const lower = String(raw || '')
      .toLowerCase()
      .replace(/ё/g, 'е');
    for (const ch of lower) {
      if (CYR_TO_LAT[ch] !== undefined) out += CYR_TO_LAT[ch];
      else if (/[a-z0-9._-]/.test(ch)) out += ch;
      else if (/\s/.test(ch)) out += '_';
    }
    out = out
      .replace(/_+/g, '_')
      .replace(/^[._-]+|[._-]+$/g, '')
      .slice(0, 32);
    if (!/^[a-z0-9._-]{3,32}$/.test(out)) return '';
    return out;
  }

  function suggestLoginFromContext({ login, companyName, phone } = {}) {
    const fromLogin = suggestLogin(login);
    if (fromLogin) return fromLogin;
    const fromCompany = suggestLogin(companyName);
    if (fromCompany) return fromCompany;
    const digits = String(phone || '').replace(/\D/g, '').slice(-7);
    if (digits.length >= 4) return suggestLogin('m_' + digits);
    return '';
  }

  function claimTitleLine(title) {
    const clean = String(title || '').trim().slice(0, 120);
    if (!clean) return '';
    return 'Ви забираєте картку „' + clean + '"';
  }

  function claimRegistrationState(source) {
    const next = safeNextPath(readParam(source, 'next'));
    const utm = readParam(source, 'utm_source');
    const roleParam = readParam(source, 'role');
    const title = String(readParam(source, 'title') || '').trim().slice(0, 120);
    const phone = String(readParam(source, 'phone') || '').trim().slice(0, 32);
    const claiming = next.includes('claim=1');
    const providerDefault =
      claiming || utm === 'tg_invite' || utm === 'card_cta' || roleParam === 'provider';
    let subtitle = '';
    if (claiming && title) subtitle = claimTitleLine(title);
    else if (claiming) {
      subtitle =
        'Створіть акаунт майстра. Сам збіг номера картку не передає. Далі підтвердження: код у Telegram або дзвінок на номер з картки.';
    } else if (providerDefault) {
      subtitle = 'Створіть акаунт майстра, потім зможете додати свій заклад на карту.';
    }
    return {
      claiming,
      role: providerDefault ? 'provider' : 'client',
      roleLocked: claiming || utm === 'tg_invite',
      title,
      phone,
      subtitle,
      hideOptionalFields: claiming,
      companyRequired: providerDefault,
      phoneRequired: claiming,
      next,
    };
  }

  return {
    CLAIM_SENT_MESSAGE,
    WEBVIEW_HINT,
    ALREADY_IN_TITLE,
    LOGIN_HINT,
    safeNextPath,
    loginRedirectHref,
    oauthSignupRole,
    isInAppWebView,
    suggestLogin,
    suggestLoginFromContext,
    claimTitleLine,
    claimRegistrationState,
  };
});

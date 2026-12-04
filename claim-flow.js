'use strict';

/**
 * Pure decision helper for claiming a card.
 * Knowing a public phone number is not proof of ownership.
 * A logged-in user whose phone does not match an unclaimed card
 * always gets the review request flow, never a "already claimed" outcome.
 */

const CLAIM_PHONE_SHARE_LIMIT = 3;

function assessPhoneShare(locations, phone, phonesMatch) {
  const match = typeof phonesMatch === 'function' ? phonesMatch : () => false;
  const matches = (Array.isArray(locations) ? locations : []).filter(
    (loc) => loc && !loc.deletedAt && !loc.providerId && match(phone, loc.phone)
  );
  const categories = [
    ...new Set(matches.map((loc) => String(loc.cat || '').trim()).filter(Boolean)),
  ];
  const many = matches.length > CLAIM_PHONE_SHARE_LIMIT;
  const unrelated = matches.length >= 2 && categories.length >= 2;
  const risk = many ? 'many' : unrelated ? 'unrelated' : 'ok';
  return {
    risk,
    needsReview: risk !== 'ok',
    count: matches.length,
    locationIds: matches.map((loc) => loc.id),
    categories,
    limit: CLAIM_PHONE_SHARE_LIMIT,
  };
}

function phoneShareNote(share) {
  if (!share || !share.needsReview) return '';
  if (share.risk === 'many') {
    return `Цей номер стоїть на ${share.count} незабраних картках, більше за ліміт ${share.limit}.`;
  }
  if (share.risk === 'unrelated') {
    const cats = (share.categories || []).join(', ');
    return `Той самий номер на картках різних категорій: ${cats}.`;
  }
  return '';
}

function decideClaimAction({
  location,
  user,
  submittedPhone,
  phonesMatch,
  mode = 'self',
  phoneShare = null,
} = {}) {
  if (!location || location.deletedAt) {
    return { action: 'not_found', message: 'Локацію не знайдено' };
  }
  const match = typeof phonesMatch === 'function' ? phonesMatch : () => false;
  const accountPhone = String(user?.phone || '').trim();
  const typedPhone = String(submittedPhone || '').trim();
  const share = phoneShare && typeof phoneShare === 'object' ? phoneShare : { needsReview: false };

  if (user && location.providerId && location.providerId === user.id) {
    return { action: 'already_owned', message: 'Цей заклад уже ваш' };
  }
  if (location.providerId && (!user || location.providerId !== user.id)) {
    return { action: 'taken', message: 'Точку вже забрав інший майстер' };
  }
  if (user?.role === 'admin') {
    return { action: 'admin', message: 'Адмін не забирає точки з карти. Призначте власника в адмінці.' };
  }

  if (!user) {
    if (mode === 'by-phone' && typedPhone && !match(typedPhone, location.phone)) {
      return { action: 'mismatch', message: 'Номер не збігається з телефоном на картці' };
    }
    return { action: 'needs_register' };
  }

  const accountMatches = Boolean(accountPhone && match(accountPhone, location.phone));

  if (mode === 'by-phone') {
    if (typedPhone && match(typedPhone, location.phone)) {
      if (accountMatches) {
        if (share.needsReview) {
          return { action: 'request_review', phone: accountPhone, reason: 'shared_phone', share };
        }
        return { action: 'needs_otp', phone: accountPhone, loggedIn: true };
      }
      return {
        action: 'request_review',
        phone: accountPhone || typedPhone,
        reason: accountPhone ? 'account_mismatch' : 'unverified_public_number',
      };
    }
    return { action: 'request_review', phone: accountPhone || typedPhone, reason: 'mismatch' };
  }

  if (accountMatches) {
    if (share.needsReview) {
      return { action: 'request_review', phone: accountPhone, reason: 'shared_phone', share };
    }
    return { action: 'needs_otp', phone: accountPhone, loggedIn: true };
  }
  return { action: 'request_review', phone: accountPhone, reason: 'mismatch' };
}

module.exports = {
  CLAIM_PHONE_SHARE_LIMIT,
  assessPhoneShare,
  phoneShareNote,
  decideClaimAction,
};

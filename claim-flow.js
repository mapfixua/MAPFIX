'use strict';

/**
 * Pure decision helper for claiming a card.
 * A logged-in user whose phone does not match an unclaimed card
 * always gets the review request flow, never a "already claimed" outcome.
 */

function decideClaimAction({
  location,
  user,
  submittedPhone,
  phonesMatch,
  mode = 'self',
} = {}) {
  if (!location || location.deletedAt) {
    return { action: 'not_found', message: 'Локацію не знайдено' };
  }
  const match = typeof phonesMatch === 'function' ? phonesMatch : () => false;
  const accountPhone = String(user?.phone || '').trim();
  const typedPhone = String(submittedPhone || '').trim();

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

  if (mode === 'by-phone') {
    if (typedPhone && match(typedPhone, location.phone)) {
      return { action: 'claim', phone: typedPhone, loggedIn: true };
    }
    return { action: 'request_review', phone: accountPhone || typedPhone };
  }

  if (accountPhone && match(accountPhone, location.phone)) {
    return { action: 'claim', phone: accountPhone, loggedIn: true };
  }
  return { action: 'request_review', phone: accountPhone };
}

module.exports = { decideClaimAction };

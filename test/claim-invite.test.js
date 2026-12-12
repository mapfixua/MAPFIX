'use strict';

require('./env.js');

const test = require('node:test');
const assert = require('node:assert/strict');
const invite = require('../claim-invite.js');

test('claimed cards never show the invite block or numbers', () => {
  const result = invite.buildClaimInvite({ claimed: true, views: 120, calls: 15 });
  assert.equal(result.show, false);
  assert.equal(result.showViews, false);
  assert.equal(result.showCalls, false);
  assert.equal(result.stats.length, 0);
  assert.equal(result.title, '');
  assert.equal(invite.claimInviteBlockHtml({ id: 'loc-1', providerId: 'u1' }, result), '');
});

test('fewer than 10 views shows only the text, with no numbers', () => {
  const none = invite.buildClaimInvite({ views: 0, calls: 9 });
  const nine = invite.buildClaimInvite({ views: 9, calls: 9 });
  for (const result of [none, nine]) {
    assert.equal(result.show, true);
    assert.equal(result.showViews, false);
    assert.equal(result.showCalls, false);
    assert.equal(result.title, 'Ваш бізнес уже представлений на MapFix');
    assert.equal(result.stats.length, 0);
    const html = invite.claimInviteBlockHtml({ id: 'loc-low' }, result);
    assert.match(html, /Ваш бізнес уже представлений на MapFix/);
    assert.doesNotMatch(html, /переглянули/);
    assert.doesNotMatch(html, /Подзвонити/);
    assert.doesNotMatch(html, /За 30 днів/);
  }
});

test('10 to 49 views shows views only', () => {
  const ten = invite.buildClaimInvite({ views: 10, calls: 7 });
  const mid = invite.buildClaimInvite({ views: 49, calls: 40 });
  assert.equal(ten.showViews, true);
  assert.equal(ten.showCalls, false);
  assert.equal(ten.title, 'Ваш бізнес уже на MapFix');
  assert.equal(ten.stats.length, 1);
  assert.equal(ten.stats[0].key, 'views');
  assert.match(ten.stats[0].text, /10 разів/);
  assert.equal(mid.showViews, true);
  assert.equal(mid.showCalls, false);
  const html = invite.claimInviteBlockHtml({ id: 'loc-1' }, mid);
  assert.match(html, /За 30 днів картку переглянули 49 разів/);
  assert.doesNotMatch(html, /Подзвонити/);
});

test('50+ views shows views and call clicks, including a honest zero', () => {
  const withCalls = invite.buildClaimInvite({ views: 50, calls: 3 });
  const zeroCalls = invite.buildClaimInvite({ views: 80, calls: 0 });
  assert.equal(withCalls.showCalls, true);
  assert.equal(withCalls.stats.length, 2);
  assert.equal(withCalls.stats[1].value, 3);
  assert.match(withCalls.stats[1].text, /Кнопку «Подзвонити» натиснули 3 рази/);
  assert.equal(zeroCalls.showCalls, true);
  assert.equal(zeroCalls.stats[1].value, 0);
  assert.match(zeroCalls.stats[1].text, /натиснули 0 разів/);
  const html = invite.claimInviteBlockHtml({ id: 'loc-1' }, zeroCalls);
  assert.match(html, /натиснули 0 разів/);
  assert.doesNotMatch(html, /кл[іи]єнт/i);
  assert.doesNotMatch(html, /лід/i);
  assert.doesNotMatch(html, /lead/i);
});

test('invite CTA uses the new wording, utm_source=card_cta and benefit copy', () => {
  const result = invite.buildClaimInvite({ views: 12, calls: 0 });
  const html = invite.cardNearbyCtaHtml({ id: 'loc-imp-1' }, result);
  assert.match(html, /Забрати картку/);
  assert.doesNotMatch(html, /Забрати картку бізнесу/);
  assert.match(html, /Безкоштовно\. Підтвердження дзвінком або кодом у Telegram/);
  assert.doesNotMatch(html, /Реєстрація за номером телефону/);
  assert.match(html, /utm_source=card_cta/);
  assert.match(html, /data-claim-cta="1"/);
  assert.match(html, /Редагувати інформацію й контакти/);
  assert.match(html, /Додавати фото та послуги/);
  assert.match(html, /Без абонплати та комісій за дзвінки/);
  assert.doesNotMatch(html, /Це ваш салон\? Заберіть картку безкоштовно/);
  assert.equal(invite.cardClaimRegisterHref({ id: 'loc-imp-1' }).includes('role=provider'), true);
  const href = invite.cardClaimRegisterHref({
    id: 'loc-imp-1',
    title: 'Швейний салон',
    phonePrefill: '+380501112233',
  });
  const url = new URL(href, 'https://mapfix.local');
  assert.equal(url.searchParams.get('role'), 'provider');
  assert.equal(url.searchParams.get('utm_source'), 'card_cta');
  assert.equal(url.searchParams.get('phone'), '+380501112233');
  assert.equal(url.searchParams.get('title'), 'Швейний салон');
  assert.equal(url.searchParams.get('next'), '/p/loc-imp-1?claim=1');
});

test('ukTimes uses Ukrainian plural forms', () => {
  assert.equal(invite.ukTimes(1), '1 раз');
  assert.equal(invite.ukTimes(2), '2 рази');
  assert.equal(invite.ukTimes(4), '4 рази');
  assert.equal(invite.ukTimes(5), '5 разів');
  assert.equal(invite.ukTimes(11), '11 разів');
  assert.equal(invite.ukTimes(21), '21 раз');
});

test('funnelFromCounts lists every step and drop-off', () => {
  const funnel = invite.funnelFromCounts({
    view: 100,
    claim_cta_click: 20,
    claim_registration_started: 15,
    claim_registration_completed: 10,
    claim_submitted: 8,
    claim_success: 5,
    claimed: 29,
    total: 593,
  });
  assert.equal(funnel.steps.length, 6);
  assert.deepEqual(
    funnel.steps.map((step) => step.key),
    [
      'card_view',
      'claim_cta_click',
      'claim_registration_started',
      'claim_registration_completed',
      'claim_submitted',
      'claim_success',
    ]
  );
  assert.equal(funnel.steps[0].dropOff, null);
  assert.equal(funnel.steps[1].count, 20);
  assert.equal(funnel.steps[1].dropOff, 80);
  assert.equal(funnel.steps[1].dropOffRate, 80);
  assert.equal(funnel.steps[1].conversionFromPrev, 20);
  assert.equal(funnel.steps[5].count, 5);
  assert.equal(funnel.claimed, 29);
  assert.equal(funnel.total, 593);
  assert.equal(funnel.unclaimed, 564);
  assert.equal(funnel.claimedShare, 4.9);
  assert.equal(funnel.ctaConversion, 25);
  assert.equal(funnel.viewConversion, 5);
  assert.equal(funnel.steps.length, 6);
  assert.equal(funnel.telegramSteps.length, 2);
  assert.equal(funnel.telegramSteps[0].count, 0);
});

test('invite stats cache returns real counts and never invents data when the source fails', async () => {
  let calls = 0;
  const stats = invite.createInviteStats({
    ttlMs: 60_000,
    async countLocationEvents() {
      calls += 1;
      return { views: 22, calls: 1, available: true };
    },
  });
  const first = await stats.inviteFor({ id: 'loc-a' });
  const second = await stats.inviteFor({ id: 'loc-a' });
  assert.equal(first.showViews, true);
  assert.equal(first.views, 22);
  assert.equal(second.views, 22);
  assert.equal(calls, 1);

  const broken = invite.createInviteStats({
    async countLocationEvents() {
      throw new Error('db down');
    },
  });
  const fallback = await broken.inviteFor({ id: 'loc-b' });
  assert.equal(fallback.show, true);
  assert.equal(fallback.showViews, false);
  assert.equal(fallback.views, 0);
  assert.equal((await broken.inviteFor({ id: 'loc-claimed', providerId: 'u1' })).show, false);
});

test('desktop dock is a compact visible CTA and stays off claimed cards', () => {
  const claimed = invite.claimDesktopDockHtml({ id: 'loc-1', providerId: 'u1' });
  assert.equal(claimed, '');
  const html = invite.claimDesktopDockHtml({ id: 'loc-imp-23eb9d07' });
  assert.match(html, /Це ваш бізнес\?/);
  assert.match(html, /Забрати картку/);
  assert.match(html, /Забрати через Telegram/);
  assert.match(html, /data-claim-result/);
  assert.doesNotMatch(html, /method="post"/);
  assert.doesNotMatch(html, /target="_blank"/);
  assert.match(html, /data-claim-cta="1"/);
  assert.match(html, /data-claim-tg="1"/);
  assert.match(html, /utm_source=card_cta/);
  assert.match(html, /\/api\/locations\/loc-imp-23eb9d07\/claim-telegram/);
  assert.doesNotMatch(html, /card-claim-invite/);
});

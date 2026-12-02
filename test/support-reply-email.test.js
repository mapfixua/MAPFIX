'use strict';

require('./env.js');

const test = require('node:test');
const assert = require('node:assert/strict');

const support = require('../support-tickets.js');

// Every dependency is mocked: no Supabase, no Resend, no Telegram, nobody is contacted.
function setup({
  email = 'client@example.com',
  chatId = null,
  emailResult = { ok: true },
  tgResult = { ok: true },
  emailThrows = false,
} = {}) {
  const store = {
    items: [
      {
        id: 't1',
        userId: 'u1',
        userLogin: 'client1',
        userRole: 'client',
        subject: 'Ремонт <колонки>',
        message: 'Потрібна допомога',
        status: 'new',
        photos: [],
        adminReply: '',
        adminPhotos: [],
        createdAt: '2026-11-29T10:00:00.000Z',
        updatedAt: '2026-11-29T10:00:00.000Z',
      },
    ],
  };
  const sent = [];
  const tg = [];
  support.__setDeps({
    loadAppState: async () => ({ ok: true, value: JSON.parse(JSON.stringify(store)) }),
    saveAppState: async (_id, value) => {
      store.items = JSON.parse(JSON.stringify(value.items));
      return { ok: true };
    },
    getUserEmail: async () => email,
    getUserTelegramChatId: async () => chatId,
    sendEmail: async (mail) => {
      if (emailThrows) throw new Error('boom');
      sent.push(mail);
      return emailResult;
    },
    sendTelegram: async (id, text) => {
      tg.push({ id, text });
      return tgResult;
    },
  });
  return { store, sent, tg };
}

test('email: sent once, not repeated when unchanged, resent when changed', async () => {
  const { store, sent, tg } = setup();
  const first = await support.updateTicketAdmin('t1', { status: 'done', adminReply: 'Добрий день, ми допоможемо.' });
  assert.equal(first.delivery.email.status, 'sent');
  assert.equal(first.delivery.telegram.status, 'unavailable');
  assert.equal(first.delivery.status, 'sent');
  assert.match(first.delivery.summary, /Email: надіслано \(cl\*\*\*@example\.com\)/);
  assert.equal(sent.length, 1);
  assert.equal(tg.length, 0);
  assert.equal(sent[0].to, 'client@example.com');
  assert.equal(sent[0].subject, 'Відповідь підтримки MapFix');
  assert.match(sent[0].html, /Добрий день, ми допоможемо\./);
  assert.match(sent[0].html, /Ремонт &lt;колонки&gt;/);
  assert.match(sent[0].text, /mapfix\.com\.ua/);
  assert.ok(!/—/.test(sent[0].html + sent[0].text), 'no em-dash');
  assert.equal(store.items[0].adminReplyEmailedText, 'Добрий день, ми допоможемо.');

  const again = await support.updateTicketAdmin('t1', { status: 'in_progress', adminReply: 'Добрий день, ми допоможемо.' });
  assert.equal(again.delivery.email.status, 'skipped');
  assert.equal(sent.length, 1);

  const changed = await support.updateTicketAdmin('t1', { adminReply: 'Оновлена відповідь.' });
  assert.equal(changed.delivery.email.status, 'sent');
  assert.equal(sent.length, 2);
});

test('both channels when the client has email and Telegram', async () => {
  const { store, sent, tg } = setup({ chatId: 12345 });
  const r = await support.updateTicketAdmin('t1', { adminReply: 'Відповідь' });
  assert.equal(r.delivery.email.status, 'sent');
  assert.equal(r.delivery.telegram.status, 'sent');
  assert.equal(sent.length, 1);
  assert.equal(tg.length, 1);
  assert.equal(tg[0].id, 12345);
  assert.match(tg[0].text, /Відповідь/);
  assert.match(tg[0].text, /Ремонт <колонки>/);
  assert.ok(!/—/.test(tg[0].text));
  assert.equal(store.items[0].adminReplyTelegramText, 'Відповідь');

  const again = await support.updateTicketAdmin('t1', { adminReply: 'Відповідь' });
  assert.equal(again.delivery.status, 'skipped');
  assert.equal(sent.length, 1);
  assert.equal(tg.length, 1);
});

test('Telegram only when there is no email', async () => {
  const { sent, tg } = setup({ email: '', chatId: 777 });
  const r = await support.updateTicketAdmin('t1', { adminReply: 'Відповідь' });
  assert.equal(r.delivery.email.status, 'unavailable');
  assert.equal(r.delivery.telegram.status, 'sent');
  assert.equal(r.delivery.status, 'sent');
  assert.equal(sent.length, 0);
  assert.equal(tg.length, 1);
});

test('no contact at all: reply is saved, admin sees «Немає контакту для відправки»', async () => {
  const { store, sent, tg } = setup({ email: '', chatId: null });
  const r = await support.updateTicketAdmin('t1', { adminReply: 'Відповідь' });
  assert.equal(r.delivery.status, 'no_contact');
  assert.match(r.delivery.summary, /^Немає контакту для відправки/);
  assert.equal(store.items[0].adminReply, 'Відповідь');
  assert.equal(sent.length + tg.length, 0);
});

test('empty reply sends nothing', async () => {
  const { sent, tg } = setup({ chatId: 1 });
  const r = await support.updateTicketAdmin('t1', { status: 'in_progress', adminReply: '   ' });
  assert.equal(r.delivery.status, 'skipped');
  assert.equal(sent.length + tg.length, 0);
});

test('provider failures never break saving, are reported per channel and retried next save', async () => {
  const { store, sent } = setup({
    chatId: 5,
    emailResult: { ok: false, error: 'send_failed', detail: 'domain not verified' },
    tgResult: { ok: false, error: 'not_configured' },
  });
  const r = await support.updateTicketAdmin('t1', { status: 'done', adminReply: 'Відповідь' });
  assert.equal(r.delivery.status, 'failed');
  assert.match(r.delivery.email.message, /Email: не надіслано: .*domain not verified/);
  assert.match(r.delivery.telegram.message, /Telegram: не надіслано: .*TELEGRAM_BOT_TOKEN/);
  assert.equal(store.items[0].status, 'done');
  assert.equal(store.items[0].adminReply, 'Відповідь');
  assert.equal(store.items[0].adminReplyEmailedText, undefined);
  assert.equal(store.items[0].adminReplyTelegramText, undefined);
  await support.updateTicketAdmin('t1', { adminReply: 'Відповідь' });
  assert.equal(sent.length, 2, 'failed email is retried');
});

test('one channel failing does not block the other', async () => {
  const { store } = setup({ chatId: 5, tgResult: { ok: false, error: 'blocked' } });
  const r = await support.updateTicketAdmin('t1', { adminReply: 'Відповідь' });
  assert.equal(r.delivery.email.status, 'sent');
  assert.equal(r.delivery.telegram.status, 'failed');
  assert.equal(store.items[0].adminReplyEmailedText, 'Відповідь');
  assert.equal(store.items[0].adminReplyTelegramText, undefined);
});

test('thrown errors are reported, never thrown', async () => {
  setup({ emailThrows: true });
  const r = await support.updateTicketAdmin('t1', { adminReply: 'B' });
  assert.equal(r.delivery.email.status, 'failed');
  assert.match(r.delivery.email.message, /boom/);
});

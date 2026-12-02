'use strict';

const crypto = require('crypto');
const appStateStore = require('./app-state-store.js');
const { uploadSupportPhoto } = require('./location-photos.js');

const TICKETS_ID = 'support_tickets';
const MAX_PHOTOS = 3;
const MAX_MESSAGE = 4000;
const STATUSES = ['new', 'in_progress', 'done'];
const REPLY_EMAIL_SUBJECT = 'Відповідь підтримки MapFix';

// Replaceable in tests so nothing touches Supabase or sends real mail.
const deps = {
  loadAppState: (...a) => appStateStore.loadAppState(...a),
  saveAppState: (...a) => appStateStore.saveAppState(...a),
  async getUserEmail(userId) {
    if (!userId) return '';
    const { supabaseClient, USERS_TABLE } = require('./supabaseClient.js');
    const { data, error } = await supabaseClient
      .from(USERS_TABLE)
      .select('email')
      .eq('id', userId)
      .maybeSingle();
    if (error || !data) return '';
    return String(data.email || '').trim();
  },
  sendEmail: (...a) => require('./notifications.js').sendAppEmail(...a),
  sendTelegram: (...a) => require('./notifications.js').sendTelegramToChatId(...a),
  async getUserTelegramChatId(userId) {
    if (!userId) return null;
    const { supabaseClient, USERS_TABLE } = require('./supabaseClient.js');
    for (const column of ['telegram_id', 'telegramId']) {
      const { data, error } = await supabaseClient
        .from(USERS_TABLE)
        .select(column)
        .eq('id', userId)
        .maybeSingle();
      if (!error && data && data[column]) return Number(data[column]);
    }
    // Live users table may lack telegram_id; the bot stores the chat id on the used link token.
    const { data: link } = await supabaseClient
      .from('telegram_link_tokens')
      .select('telegram_id')
      .eq('user_id', userId)
      .not('telegram_id', 'is', null)
      .not('used_at', 'is', null)
      .order('used_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    return link && link.telegram_id ? Number(link.telegram_id) : null;
  },
};

function __setDeps(overrides) {
  Object.assign(deps, overrides || {});
}

async function readTickets() {
  const remote = await deps.loadAppState(TICKETS_ID, null);
  if (remote.ok && remote.value) {
    const items = Array.isArray(remote.value)
      ? remote.value
      : Array.isArray(remote.value.items)
        ? remote.value.items
        : null;
    if (items) return items;
  }
  return [];
}

async function writeTickets(tickets) {
  const list = Array.isArray(tickets) ? tickets : [];
  const remote = await deps.saveAppState(TICKETS_ID, { items: list });
  if (!remote.ok && process.env.VERCEL) {
    console.warn('[support] save failed:', remote.error?.message || remote.error);
    if (!remote.missing) throw new Error('Не вдалося зберегти звернення');
  }
  return remote;
}

function publicTicket(t) {
  if (!t) return null;
  return {
    id: t.id,
    userId: t.userId,
    userLogin: t.userLogin || '',
    userRole: t.userRole || '',
    subject: t.subject || '',
    message: t.message || '',
    status: t.status || 'new',
    photos: Array.isArray(t.photos) ? t.photos : [],
    adminReply: t.adminReply || '',
    adminPhotos: Array.isArray(t.adminPhotos) ? t.adminPhotos : [],
    createdAt: t.createdAt,
    updatedAt: t.updatedAt,
  };
}

function escapeHtml(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function siteUrl() {
  return String(process.env.PUBLIC_BASE_URL || 'https://mapfix.com.ua').replace(/\/+$/, '');
}

function maskEmail(email) {
  const [name, domain] = String(email || '').split('@');
  if (!name || !domain) return '';
  return `${name.slice(0, 2)}***@${domain}`;
}

function looksLikeEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || ''));
}

function buildReplyEmail(ticket) {
  const url = siteUrl();
  const hasPhotos = Array.isArray(ticket.adminPhotos) && ticket.adminPhotos.length > 0;
  const lines = [
    'Добрий день!',
    '',
    `Ми відповіли на ваше звернення «${ticket.subject}».`,
    '',
    'Відповідь підтримки:',
    ticket.adminReply,
  ];
  if (hasPhotos) {
    lines.push('', 'До відповіді додано фото. Їх можна переглянути у вашому кабінеті на MapFix.');
  }
  lines.push('', `Якщо залишилися питання, напишіть нам у розділі «Підтримка» на сайті: ${url}`, '', 'З повагою,', 'команда MapFix');
  const text = lines.join('\n');
  const html = [
    '<p>Добрий день!</p>',
    `<p>Ми відповіли на ваше звернення «${escapeHtml(ticket.subject)}».</p>`,
    '<p><b>Відповідь підтримки:</b></p>',
    `<div style="padding:12px;background:#f1f5f9;border-radius:8px;white-space:pre-wrap">${escapeHtml(ticket.adminReply)}</div>`,
    hasPhotos
      ? '<p>До відповіді додано фото. Їх можна переглянути у вашому кабінеті на MapFix.</p>'
      : '',
    `<p>Якщо залишилися питання, напишіть нам у розділі «Підтримка» на сайті: <a href="${escapeHtml(url)}">${escapeHtml(url.replace(/^https?:\/\//, ''))}</a></p>`,
    '<p>З повагою,<br>команда MapFix</p>',
  ].join('');
  return { subject: REPLY_EMAIL_SUBJECT, html, text };
}

const EMAIL_FAIL_REASONS = {
  email_not_configured: 'пошту ще не налаштовано (немає RESEND_API_KEY)',
  send_failed: 'сервіс пошти відхилив лист',
};

const TELEGRAM_FAIL_REASONS = {
  not_configured: 'бот не налаштовано (немає TELEGRAM_BOT_TOKEN)',
};

function buildReplyTelegramText(ticket) {
  return [
    'Відповідь підтримки MapFix',
    '',
    `Ми відповіли на ваше звернення «${ticket.subject}».`,
    '',
    ticket.adminReply,
    '',
    `Якщо залишилися питання, напишіть нам на ${siteUrl()}`,
  ].join('\n');
}

/**
 * One channel. `markKey` stores the last successfully delivered reply text,
 * so an unchanged reply is not sent again; a failed send is retried next save.
 */
async function deliverChannel({ ticket, reply, markKey, markAtKey, label, resolveTarget, send, describe, failReasons }) {
  if (ticket[markKey] === reply) {
    return { status: 'skipped', message: `${label}: відповідь не змінилась, повторно не надсилали` };
  }
  try {
    const target = await resolveTarget();
    if (!target) return { status: 'unavailable', message: `${label}: немає контакту` };
    const result = await send(target);
    if (!result || !result.ok) {
      const code = result && result.error;
      let reason = failReasons[code] || String(code || 'невідома помилка');
      if (result && result.detail) reason += `: ${result.detail}`;
      return { status: 'failed', message: `${label}: не надіслано: ${reason}` };
    }
    ticket[markKey] = reply;
    ticket[markAtKey] = new Date().toISOString();
    return { status: 'sent', message: `${label}: надіслано${describe ? ` (${describe(target)})` : ''}` };
  } catch (err) {
    console.warn(`[support] reply ${label}:`, err && err.message);
    return { status: 'failed', message: `${label}: не надіслано: ${(err && err.message) || 'помилка'}` };
  }
}

/**
 * Sends the admin reply to the ticket author (email and/or Telegram) when the
 * reply is new or changed. Never throws. Marks the ticket per channel on success.
 * Result: { email, telegram, status, summary } with per-channel
 * { status: 'sent'|'failed'|'skipped'|'unavailable', message }.
 */
async function sendReplyNotifications(ticket) {
  const reply = String(ticket.adminReply || '').trim();
  if (!reply) {
    const none = { status: 'skipped', message: '' };
    return { email: none, telegram: none, status: 'skipped', summary: '' };
  }
  const payload = { ...ticket, adminReply: reply };

  let emailTarget;
  const email = await deliverChannel({
    ticket,
    reply,
    markKey: 'adminReplyEmailedText',
    markAtKey: 'adminReplyEmailedAt',
    label: 'Email',
    resolveTarget: async () => {
      const addr = await deps.getUserEmail(ticket.userId);
      emailTarget = addr && looksLikeEmail(addr) ? addr : '';
      return emailTarget;
    },
    send: (to) => deps.sendEmail({ to, ...buildReplyEmail(payload) }),
    describe: maskEmail,
    failReasons: EMAIL_FAIL_REASONS,
  });

  const telegram = await deliverChannel({
    ticket,
    reply,
    markKey: 'adminReplyTelegramText',
    markAtKey: 'adminReplyTelegramAt',
    label: 'Telegram',
    resolveTarget: () => deps.getUserTelegramChatId(ticket.userId),
    send: (chatId) => deps.sendTelegram(chatId, buildReplyTelegramText(payload)),
    describe: null,
    failReasons: TELEGRAM_FAIL_REASONS,
  });

  const noContact = email.status === 'unavailable' && telegram.status === 'unavailable';
  const anyFailed = email.status === 'failed' || telegram.status === 'failed';
  const anySent = email.status === 'sent' || telegram.status === 'sent';
  const status = noContact ? 'no_contact' : anyFailed ? 'failed' : anySent ? 'sent' : 'skipped';
  const summary = noContact
    ? 'Немає контакту для відправки (у клієнта немає ні пошти, ні Telegram)'
    : [email.message, telegram.message].join('. ');
  return { email, telegram, status, summary };
}

async function createTicket({ user, subject, message, photoDataUrls }) {
  const subj = String(subject || '').trim().slice(0, 120);
  const msg = String(message || '').trim().slice(0, MAX_MESSAGE);
  if (subj.length < 3) throw new Error('Вкажіть тему (мін. 3 символи)');
  if (msg.length < 5) throw new Error('Опишіть проблему детальніше');

  const id = crypto.randomUUID();
  const photos = [];
  const urls = Array.isArray(photoDataUrls) ? photoDataUrls.slice(0, MAX_PHOTOS) : [];
  for (const dataUrl of urls) {
    if (!dataUrl) continue;
    const uploaded = await uploadSupportPhoto({ ticketId: id, userId: user.id, dataUrl });
    photos.push(uploaded);
  }

  const now = new Date().toISOString();
  const ticket = {
    id,
    userId: user.id,
    userLogin: user.login || '',
    userRole: user.role || '',
    subject: subj,
    message: msg,
    status: 'new',
    photos,
    adminReply: '',
    adminPhotos: [],
    createdAt: now,
    updatedAt: now,
  };

  const list = await readTickets();
  list.unshift(ticket);
  await writeTickets(list);
  return publicTicket(ticket);
}

async function listTicketsForUser(userId) {
  const list = await readTickets();
  return list.filter((t) => t.userId === userId).map(publicTicket);
}

async function listAllTickets() {
  const list = await readTickets();
  return list.map(publicTicket);
}

async function updateTicketAdmin(ticketId, { status, adminReply, photoDataUrls, adminUserId }) {
  const list = await readTickets();
  const idx = list.findIndex((t) => t.id === ticketId);
  if (idx === -1) throw new Error('Звернення не знайдено');
  const ticket = list[idx];

  if (status) {
    const s = String(status).trim();
    if (!STATUSES.includes(s)) throw new Error('Невідомий статус');
    ticket.status = s;
  }
  if (adminReply !== undefined) {
    ticket.adminReply = String(adminReply || '').trim().slice(0, MAX_MESSAGE);
  }

  const urls = Array.isArray(photoDataUrls) ? photoDataUrls.slice(0, MAX_PHOTOS) : [];
  if (urls.length) {
    if (!Array.isArray(ticket.adminPhotos)) ticket.adminPhotos = [];
    for (const dataUrl of urls) {
      if (!dataUrl) continue;
      if (ticket.adminPhotos.length >= MAX_PHOTOS) break;
      const uploaded = await uploadSupportPhoto({
        ticketId,
        userId: adminUserId || 'admin',
        dataUrl,
      });
      ticket.adminPhotos.push(uploaded);
    }
  }

  // Save first; a mail problem must never block saving the reply.
  ticket.updatedAt = new Date().toISOString();
  list[idx] = ticket;
  await writeTickets(list);

  const delivery = await sendReplyNotifications(ticket);
  if (delivery.email.status === 'sent' || delivery.telegram.status === 'sent') {
    await writeTickets(list).catch((err) => {
      console.warn('[support] could not store delivery mark:', err && err.message);
    });
  }
  return { ticket: publicTicket(ticket), delivery };
}

async function countOpenTickets() {
  const list = await readTickets();
  return list.filter((t) => t.status === 'new' || t.status === 'in_progress').length;
}

module.exports = {
  STATUSES,
  MAX_PHOTOS,
  createTicket,
  listTicketsForUser,
  listAllTickets,
  updateTicketAdmin,
  countOpenTickets,
  buildReplyEmail,
  __setDeps,
};

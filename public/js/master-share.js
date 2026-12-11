/**
 * Compact «Поділитись» block shown after a master claims or registers a card.
 * Static copy only: no Supabase, no extra catalog request.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.MapfixMasterShare = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const UTM = 'utm_source=master_share&utm_medium=social&utm_campaign=claim';
  const STYLE_ID = 'master-share-style';

  function cardShareUrl(locationId, origin) {
    const root = String(origin || 'https://www.mapfix.com.ua').replace(/\/$/, '');
    const id = encodeURIComponent(String(locationId || '').trim());
    return root + '/p/' + id + '?' + UTM;
  }

  function shareLines(title) {
    const name = String(title || '').trim();
    const first = name
      ? 'Моя картка на Mapfix: «' + name + '».'
      : 'Моя картка на Mapfix уже відкрита.';
    return [
      first,
      'Київ: графік, ціни і телефон на одній картці.',
      'Клієнти дзвонять напряму, без комісії.',
    ];
  }

  function shareText(opts) {
    const input = opts || {};
    const url = input.url || cardShareUrl(input.locationId, input.origin);
    return shareLines(input.title).concat(url).join('\n');
  }

  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function blockHtml(opts) {
    const input = opts || {};
    const url = cardShareUrl(input.locationId, input.origin);
    const rawTitle = String(input.title || '').trim();
    const lines = shareLines(rawTitle);
    const lead = String(input.lead || '').trim();
    return (
      '<section class="master-share" data-master-share="1" data-share-url="' +
      esc(url) +
      '" data-share-title="' +
      esc(rawTitle) +
      '" onclick="event.stopPropagation()">' +
      (lead ? '<p class="master-share-lead">' + esc(lead) + '</p>' : '') +
      '<p class="master-share-title">Поділитись</p>' +
      '<p class="master-share-text" data-share-message>' +
      lines.map(esc).join('<br>') +
      '</p>' +
      '<a class="master-share-link" href="' +
      esc(url) +
      '" target="_blank" rel="noopener">' +
      esc(url) +
      '</a>' +
      '<div class="master-share-actions">' +
      '<button type="button" data-share-action="share">Поділитись</button>' +
      '<button type="button" data-share-action="copy">Скопіювати текст</button>' +
      '</div>' +
      '<p class="master-share-status" data-share-status hidden></p>' +
      '</section>'
    );
  }

  function ensureStyles() {
    if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent =
      '.master-share{margin:10px 0;padding:12px;border:1px solid #9ee8e0;border-radius:14px;background:#e6faf8;color:#0b0d10}' +
      '.master-share-lead{margin:0 0 6px;font-size:13px;font-weight:700;line-height:1.4}' +
      '.master-share-title{margin:0 0 6px;font-size:15px;font-weight:800}' +
      '.master-share-text{margin:0 0 8px;font-size:13px;line-height:1.45;white-space:normal}' +
      '.master-share-link{display:block;margin:0 0 10px;font-size:13px;font-weight:700;line-height:1.4;word-break:break-all;color:#0b0d10}' +
      '.master-share-actions{display:flex;flex-wrap:wrap;gap:8px}' +
      '.master-share-actions button{flex:1 1 150px;min-height:44px;padding:10px 12px;border:0;border-radius:12px;background:#0b0d10;color:#fff;font:inherit;font-size:14px;font-weight:800;cursor:pointer}' +
      '.master-share-actions button[data-share-action="copy"]{background:#fff;color:#0b0d10;border:1px solid #0b0d10}' +
      '.master-share-status{margin:8px 0 0;font-size:12px;font-weight:700}';
    document.head.appendChild(style);
  }

  function setStatus(root, text) {
    const el = root.querySelector('[data-share-status]');
    if (!el) return;
    el.hidden = !text;
    el.textContent = text || '';
  }

  async function writeClipboard(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return;
    }
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.left = '-9999px';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    if (!ok) throw new Error('copy');
  }

  function bind(root) {
    if (!root || root.dataset.shareBound === '1') return;
    root.dataset.shareBound = '1';
    ensureStyles();
    root.addEventListener('click', async (event) => {
      const btn = event.target && event.target.closest ? event.target.closest('[data-share-action]') : null;
      if (!btn || !root.contains(btn)) return;
      event.preventDefault();
      event.stopPropagation();
      const url = root.getAttribute('data-share-url') || '';
      const title = root.getAttribute('data-share-title') || '';
      const full = shareText({ title, url });
      const message = shareLines(title).join('\n');
      const action = btn.getAttribute('data-share-action');
      try {
        if (action === 'share' && navigator.share) {
          try {
            await navigator.share({ title: title || 'Mapfix', text: message, url });
            setStatus(root, 'Готово');
            return;
          } catch (err) {
            if (err && err.name === 'AbortError') return;
          }
        }
        await writeClipboard(full);
        setStatus(root, 'Текст скопійовано');
      } catch (_) {
        window.prompt('Скопіюйте текст:', full);
      }
    });
  }

  return {
    UTM,
    cardShareUrl,
    shareLines,
    shareText,
    blockHtml,
    bind,
  };
});

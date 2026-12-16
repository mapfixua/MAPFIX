'use strict';

/**
 * Category and location sheets. Loaded on the first tap.
 * Reads taxonomy and points already on the page. No catalog refetch.
 */
(function () {
  const SMALL = 3;
  let host = null;
  let mode = 'categories';
  let groupId = null;
  let query = '';
  let showSmall = false;
  let phraseTimer = null;

  const ICONS = {
    home_repair: 'home_repair',
    repair: 'repair',
    auto: 'auto',
    beauty: 'beauty',
    health: 'health',
    legal: 'legal',
    education: 'education',
    pets: 'pets',
    it: 'it',
    events: 'events',
    sport: 'sport',
    food: 'food',
    moving: 'moving',
    rental: 'rental',
    dentistry: 'dentistry',
  };

  function api() {
    return window.MapfixMap || null;
  }

  function icon(id) {
    const key = ICONS[id] || id || 'home_repair';
    return '<svg class="ux-ico" viewBox="0 0 24 24" width="28" height="28" aria-hidden="true"><use href="#ux-' + key + '"></use></svg>';
  }

  function groups() {
    const map = api();
    return map && map.groups ? map.groups() : [];
  }

  function count(cat, sub) {
    const map = api();
    return map && map.count ? map.count(cat, sub) : 0;
  }

  function rowsFor(group) {
    const map = api();
    const rows = map && map.groupRows ? map.groupRows(group) : [];
    return rows
      .map((row) => ({ ...row, count: count(row.cat, row.sub) }))
      .sort((a, b) => b.count - a.count || String(a.name).localeCompare(String(b.name), 'uk'));
  }

  function splitRows(rows) {
    const main = [];
    const rest = [];
    rows.forEach((row) => {
      if (row.count >= SMALL) main.push(row);
      else rest.push(row);
    });
    if (!main.length) {
      rows.forEach((row, index) => {
        if (index < 6 && row.count > 0) main.push(row);
        else rest.push(row);
      });
    }
    return { main, rest };
  }

  function matches(text) {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return String(text || '').toLowerCase().includes(q);
  }

  function shouldDismiss(dy, height, velocity) {
    if (dy < 10) return false;
    if (velocity > 0.7 && dy > 28) return true;
    return height > 0 && dy > height * 0.25;
  }

  function bindSwipe(sheet) {
    if (!sheet || sheet.dataset.swipe) return;
    sheet.dataset.swipe = '1';
    const body = sheet.querySelector('.ux-sheet-body');
    let drag = null;

    function onMove(e) {
      if (!drag || e.pointerId !== drag.id) return;
      const dy = e.clientY - drag.y;
      const now = performance.now();
      const dt = now - drag.lastT;
      if (dt > 0) drag.vel = (e.clientY - drag.lastY) / dt;
      drag.lastY = e.clientY;
      drag.lastT = now;
      if (drag.mode === null) {
        if (Math.abs(dy) < 8 && Math.abs(e.clientX - drag.x) < 8) return;
        const atTop = !body || body.scrollTop <= 0;
        if (!drag.fromChrome && (!atTop || dy < 0)) {
          drag.mode = 'scroll';
          return;
        }
        if (dy <= 0) {
          drag.mode = 'scroll';
          return;
        }
        drag.mode = 'sheet';
        sheet.classList.add('is-dragging');
        if (body) body.style.overflow = 'hidden';
      }
      if (drag.mode !== 'sheet') return;
      drag.dy = Math.max(0, dy);
      sheet.style.transform = 'translate3d(0,' + drag.dy + 'px,0)';
      if (e.cancelable) e.preventDefault();
    }

    function finish(e) {
      if (!drag || (e && e.pointerId != null && e.pointerId !== drag.id)) return;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
      const moved = drag.mode === 'sheet';
      const dy = drag.dy;
      const vel = drag.vel;
      drag = null;
      if (body) body.style.overflow = '';
      sheet.classList.remove('is-dragging');
      if (!moved) {
        sheet.style.transform = '';
        return;
      }
      const height = sheet.getBoundingClientRect().height || sheet.offsetHeight || 1;
      if (shouldDismiss(dy, height, vel)) {
        sheet.style.transition = 'transform 180ms ease';
        sheet.style.transform = 'translate3d(0,100%,0)';
        let done = false;
        const end = () => {
          if (done) return;
          done = true;
          sheet.removeEventListener('transitionend', end);
          sheet.style.transition = '';
          sheet.style.transform = '';
          close();
        };
        sheet.addEventListener('transitionend', end);
        setTimeout(end, 220);
      } else {
        sheet.style.transition = 'transform 180ms ease';
        sheet.style.transform = 'translate3d(0,0,0)';
        const clear = () => {
          sheet.style.transition = '';
          sheet.style.transform = '';
        };
        sheet.addEventListener('transitionend', clear, { once: true });
      }
    }

    sheet.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (e.target.closest('input, textarea, button, a, select, label')) return;
      const fromChrome = !!e.target.closest('.ux-sheet-handle, .ux-sheet-top');
      const atTop = !body || body.scrollTop <= 0;
      if (!fromChrome && !atTop) return;
      drag = {
        id: e.pointerId,
        y: e.clientY,
        x: e.clientX,
        lastY: e.clientY,
        lastT: performance.now(),
        fromChrome,
        mode: null,
        dy: 0,
        vel: 0,
      };
      window.addEventListener('pointermove', onMove, { passive: false });
      window.addEventListener('pointerup', finish);
      window.addEventListener('pointercancel', finish);
    });
  }

  function ensure() {
    if (host) return host;
    host = document.createElement('div');
    host.id = 'uxSheetHost';
    host.hidden = true;
    host.innerHTML =
      '<div class="ux-sheet-back" data-ux-close="1"></div>' +
      '<div class="ux-sheet" role="dialog" aria-modal="true" aria-labelledby="uxSheetTitle">' +
      '<div class="ux-sheet-handle"></div>' +
      '<div class="ux-sheet-top">' +
      '<button type="button" class="ux-back" id="uxSheetBack" hidden>Назад</button>' +
      '<div class="ux-search">' +
      '<input id="uxSheetSearch" type="search" placeholder="Пошук послуги" autocomplete="off" enterkeyhint="search">' +
      '<button type="button" class="ux-mic" id="uxSheetMic" hidden aria-label="Голосовий пошук" title="Голосовий пошук">' +
      '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M12 4a3 3 0 0 1 3 3v5a3 3 0 0 1-6 0V7a3 3 0 0 1 3-3Z" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="M7 11a5 5 0 0 0 10 0M12 16v3M9 19h6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>' +
      '</button></div>' +
      '<button type="button" class="ux-sheet-close" data-ux-close="1">Закрити</button>' +
      '</div>' +
      '<div class="ux-sheet-body" id="uxSheetBody"></div>' +
      '</div>';
    document.body.appendChild(host);
    bindSwipe(host.querySelector('.ux-sheet'));
    host.addEventListener('click', onClick);
    host.querySelector('#uxSheetSearch').addEventListener('input', onSearch);
    const mic = host.querySelector('#uxSheetMic');
    if (mic) mic.addEventListener('click', onMic);
    return host;
  }

  function syncMic() {
    const mic = host && host.querySelector('#uxSheetMic');
    if (!mic) return;
    const ok = Boolean(window.MapfixMap && window.MapfixMap.voiceSupported && window.MapfixMap.listenOnce);
    mic.hidden = !ok;
  }

  async function onMic(event) {
    event.preventDefault();
    event.stopPropagation();
    const map = api();
    const mic = host.querySelector('#uxSheetMic');
    const input = host.querySelector('#uxSheetSearch');
    if (!map || !map.listenOnce || !input) return;
    mic.classList.add('is-on');
    try {
      const text = await map.listenOnce();
      if (!text) return;
      input.value = text;
      query = text;
      showSmall = false;
      const applied = await map.applyPhrase(text);
      if (applied) close();
      else render();
    } catch (_) {
      /* no speech or the browser has no recogniser */
    } finally {
      if (mic) mic.classList.remove('is-on');
    }
  }

  function onSearch(event) {
    query = event.target.value || '';
    showSmall = false;
    render();
    clearTimeout(phraseTimer);
    if (query.trim().length >= 4) {
      phraseTimer = setTimeout(() => {
        const map = api();
        if (map && map.prefetchPhrase) map.prefetchPhrase();
      }, 240);
    }
  }

  function open(next) {
    ensure();
    mode = next === 'where' ? 'where' : 'categories';
    groupId = null;
    query = '';
    showSmall = false;
    const input = host.querySelector('#uxSheetSearch');
    if (input) {
      input.value = '';
      input.placeholder = mode === 'where' ? 'Район або мікрорайон' : 'Пошук послуги';
    }
    host.hidden = false;
    const sheet = host.querySelector('.ux-sheet');
    if (sheet) {
      sheet.style.transition = '';
      sheet.style.transform = '';
    }
    syncMic();
    if (!host.dataset.bound) {
      host.dataset.bound = '1';
      window.addEventListener('mapfix-locations', render);
      window.addEventListener('mapfix-phrase', render);
    }
    render();
  }

  function close() {
    if (!host) return;
    const sheet = host.querySelector('.ux-sheet');
    if (sheet) {
      sheet.style.transition = '';
      sheet.style.transform = '';
      sheet.classList.remove('is-dragging');
    }
    host.hidden = true;
    groupId = null;
  }

  function onClick(event) {
    const t = event.target.closest('[data-ux-close], [data-ux-group], [data-ux-sub], [data-ux-back], [data-ux-more], [data-ux-place], [data-ux-near], [data-ux-radius], [data-ux-phrase]');
    if (!t || !host.contains(t)) return;
    if (t.hasAttribute('data-ux-close')) {
      close();
      return;
    }
    if (t.hasAttribute('data-ux-back')) {
      groupId = null;
      showSmall = false;
      render();
      return;
    }
    if (t.hasAttribute('data-ux-more')) {
      showSmall = true;
      render();
      return;
    }
    const map = api();
    if (!map) return;
    if (t.hasAttribute('data-ux-group')) {
      const id = t.getAttribute('data-ux-group');
      if (id === 'dentistry') {
        map.select('medical', 'dentistry');
        close();
        return;
      }
      groupId = id;
      showSmall = false;
      render();
      return;
    }
    if (t.hasAttribute('data-ux-sub')) {
      map.select(t.getAttribute('data-cat'), t.getAttribute('data-sub'));
      close();
      return;
    }
    if (t.hasAttribute('data-ux-near')) {
      map.nearMe();
      close();
      return;
    }
    if (t.hasAttribute('data-ux-radius')) {
      map.setRadius(Number(t.getAttribute('data-ux-radius')));
      render();
      return;
    }
    if (t.hasAttribute('data-ux-place')) {
      const key = t.getAttribute('data-ux-place');
      if (t.getAttribute('data-kind') === 'area') map.applyArea(key);
      else map.applyPlace(key);
      close();
      return;
    }
    if (t.hasAttribute('data-ux-phrase')) {
      map.applyPhrase(t.getAttribute('data-ux-phrase'));
      close();
    }
  }

  function phraseHitHtml() {
    const map = api();
    const hit = map && map.peekPhrase ? map.peekPhrase(query) : null;
    if (!hit || !hit.label) return '';
    return '<button type="button" class="ux-hit" data-ux-phrase="' + escapeAttr(query) + '">' + escapeText(hit.label) + '</button>';
  }

  function renderCategories() {
    const back = host.querySelector('#uxSheetBack');
    if (back) back.hidden = !groupId;
    const body = host.querySelector('#uxSheetBody');
    if (!groupId) {
      const tiles = [];
      groups().forEach((group) => {
        const subs = rowsFor(group);
        const named = matches(group.name) || subs.some((row) => matches(row.name));
        if (query.trim() && !named) return;
        tiles.push(
          '<button type="button" class="ux-tile" data-ux-group="' + escapeAttr(group.id) + '">' +
            icon(group.id) + '<span>' + escapeText(group.name) + '</span></button>'
        );
      });
      if (!query.trim() || matches('стоматолог') || matches('стоматологія')) {
        tiles.push(
          '<button type="button" class="ux-tile' + (api()?.state?.subcategory === 'dentistry' ? ' is-active' : '') + '" data-ux-group="dentistry">' +
            icon('dentistry') + '<span>Стоматологія</span></button>'
        );
      }
      body.innerHTML =
        phraseHitHtml() +
        (tiles.length
          ? '<div class="ux-grid">' + tiles.join('') + '</div>'
          : '<p class="ux-hint">Нічого не знайдено. Спробуйте «сантехнік» або «манікюр».</p>');
      return;
    }
    const group = groups().find((row) => row.id === groupId);
    if (!group) {
      groupId = null;
      renderCategories();
      return;
    }
    let rows = rowsFor(group).filter((row) => !query.trim() || matches(row.name) || matches(group.name));
    const parts = splitRows(rows);
    const visible = showSmall || query.trim() ? rows : parts.main;
    const chips = visible
      .map((row) => {
        const active = api()?.state?.category === row.cat && api()?.state?.subcategory === row.sub;
        return (
          '<button type="button" class="ux-chip' + (active ? ' is-active' : '') + '" data-ux-sub="1" data-cat="' +
          escapeAttr(row.cat) + '" data-sub="' + escapeAttr(row.sub) + '">' +
          escapeText(row.name) + ' <b>' + row.count + '</b></button>'
        );
      })
      .join('');
    const more =
      !showSmall && !query.trim() && parts.rest.length
        ? '<button type="button" class="ux-more" data-ux-more="1">Ще ' + parts.rest.length + '</button>'
        : '';
    body.innerHTML =
      '<h2 class="ux-title" id="uxSheetTitle">' + escapeText(group.name) + '</h2>' +
      phraseHitHtml() +
      '<div class="ux-chips">' + (chips || '<p class="ux-hint">Поки немає карток у цій групі.</p>') + '</div>' +
      more;
  }

  function renderWhere() {
    const back = host.querySelector('#uxSheetBack');
    if (back) back.hidden = true;
    const map = api();
    const state = map ? map.state : {};
    const radii = [1, 3, 5, 10]
      .map((km) => {
        const on = Number(state.radiusKm) === km;
        return '<button type="button"' + (on ? ' class="is-active"' : '') + ' data-ux-radius="' + km + '">' + km + ' км</button>';
      })
      .join('');
    const places = (map && map.places ? map.places() : [])
      .filter((place) => !query.trim() || matches(place.name))
      .map((place) => {
        const on = place.kind === 'area' ? state.area === place.key : state.focusKey === place.key;
        return (
          '<button type="button" class="ux-place' + (on ? ' is-active' : '') + '" data-ux-place="' +
          escapeAttr(place.key) + '" data-kind="' + place.kind + '">' + escapeText(place.name) + '</button>'
        );
      })
      .join('');
    host.querySelector('#uxSheetBody').innerHTML =
      '<button type="button" class="ux-tile" data-ux-near="1" style="width:100%;margin-bottom:10px">' +
      icon('near') + '<span>Поруч зі мною</span></button>' +
      '<p class="ux-title" id="uxSheetTitle">Радіус</p>' +
      '<div class="ux-radius">' + radii + '</div>' +
      '<p class="ux-title">Район</p>' +
      places +
      '<p class="ux-hint">Після руху карти з’явиться кнопка «Шукати в цій області».</p>';
  }

  function render() {
    if (!host || host.hidden) return;
    if (mode === 'where') renderWhere();
    else renderCategories();
  }

  function escapeText(value) {
    return String(value || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function escapeAttr(value) {
    return escapeText(value).replace(/"/g, '&quot;');
  }

  const sheetsApi = { open, close, shouldDismiss };
  if (typeof window !== 'undefined') window.MapfixSheets = sheetsApi;
  if (typeof module === 'object' && module.exports) module.exports = { shouldDismiss };
})();

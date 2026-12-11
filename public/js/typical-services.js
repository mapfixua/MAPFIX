/**
 * Typical price lines for the master card editor.
 * The catalog itself is public/typical-services.json (Vercel CDN).
 * This file only matches a card to a template and merges lines into the
 * prices the editor already saves. It does not read or write Supabase.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.MapfixTypicalServices = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  function normalize(value) {
    return String(value || '')
      .toLowerCase()
      .replace(/ʼ/g, "'")
      .replace(/\s+/g, ' ')
      .trim();
  }

  function escapeRegExp(value) {
    return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function hasWord(blob, word) {
    const needle = normalize(word);
    if (!needle) return false;
    const re = new RegExp('(^|[^а-яіїєґa-z0-9])' + escapeRegExp(needle) + '([^а-яіїєґa-z0-9]|$)', 'i');
    return re.test(blob);
  }

  function categoriesOf(data) {
    const list = data && Array.isArray(data.categories) ? data.categories : [];
    return list.filter((row) => row && row.id && row.label && Array.isArray(row.services));
  }

  function create(data) {
    const categories = categoriesOf(data);

    function byId(id) {
      return categories.find((row) => row.id === id) || null;
    }

    function detect(ctx) {
      const input = ctx || {};
      const subs = new Set((input.subcats || []).map((key) => String(key || '').trim()).filter(Boolean));
      const blob = normalize(
        [input.title, input.text, input.catName, ...(input.subcatNames || [])].filter(Boolean).join(' ')
      );
      const scored = categories.map((cat) => {
        const match = cat.match || {};
        const subHit = (match.subcats || []).some((key) => subs.has(key));
        const excluded = (match.exclude || []).some((word) => blob.includes(normalize(word)));
        let score = 0;
        if (!excluded || subHit) {
          (match.keywords || []).forEach((word) => {
            if (word && blob.includes(normalize(word))) score += 2;
          });
          (match.words || []).forEach((word) => {
            if (hasWord(blob, word)) score += 3;
          });
        }
        return { id: cat.id, label: cat.label, subHit, score };
      });
      const subHits = scored.filter((row) => row.subHit);
      if (subHits.length > 1) return null;
      if (subHits.length === 1) return { id: subHits[0].id, label: subHits[0].label };
      const textHits = scored.filter((row) => row.score > 0);
      if (textHits.length !== 1) return null;
      return { id: textHits[0].id, label: textHits[0].label };
    }

    function appendPrices(existing, categoryId) {
      const cat = byId(categoryId);
      const next = existing && typeof existing === 'object' ? { ...existing } : {};
      const added = [];
      if (!cat) return { prices: next, added, category: null };
      cat.services.forEach((row) => {
        const name = String(row && row.name ? row.name : '').trim();
        const price = String(row && row.price ? row.price : '').trim();
        if (!name || !price) return;
        if (String(next[name] || '').trim()) return;
        next[name] = price;
        added.push(name);
      });
      return { prices: next, added, category: { id: cat.id, label: cat.label } };
    }

    return {
      categories: categories.map((cat) => ({
        id: cat.id,
        label: cat.label,
        services: cat.services.map((row) => ({ name: row.name, price: row.price })),
      })),
      detect,
      appendPrices,
      byId,
    };
  }

  function formatLines(prices) {
    return Object.entries(prices || {})
      .filter(([name, price]) => String(name || '').trim() && String(price || '').trim())
      .map(([name, price]) => String(name).trim() + ': ' + String(price).trim())
      .join('\n');
  }

  function parseLines(text) {
    const prices = {};
    String(text || '')
      .split(/\r?\n/)
      .forEach((line) => {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) return;
        const idx = trimmed.indexOf(':');
        if (idx < 1) return;
        const name = trimmed.slice(0, idx).trim();
        const price = trimmed.slice(idx + 1).trim();
        if (!name || !price) return;
        prices[name] = price;
      });
    return prices;
  }

  return {
    create,
    formatLines,
    parseLines,
    url: '/typical-services.json',
  };
});

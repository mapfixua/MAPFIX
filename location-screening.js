'use strict';

/**
 * Location screening: one pure function shared by every path that can put a
 * place on the map (Places v2 / import_candidates, OSM import, city_gemini,
 * google_maps_url, telegram_ads, Excel, admin, master).
 *
 * screenLocation(input, { existing, index, skip }) -> { verdict, reasons, codes }
 *   verdict: 'ok' | 'review' | 'block'
 *   reasons: [{ code, severity: 'review' | 'block', message, match?, otherId? }]
 *
 * It never touches the network or the database and never mutates its input.
 * Accepts a location row/object or an import_candidates row.
 */

const { normalizePhone } = require('./phone-normalize.js');

// ---------------------------------------------------------------- text helpers

function norm(value) {
  return String(value == null ? '' : value)
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[ʼ’`']/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// JS \b does not understand Cyrillic, so use Unicode-aware look-arounds.
const B = '(?<![\\p{L}\\p{N}])';
const E = '(?![\\p{L}\\p{N}])';

/** whole word(s); alternatives separated by | */
function word(alternatives) {
  return new RegExp(`${B}(?:${alternatives})${E}`, 'iu');
}

/** word start (prefix match: «еротичн» matches «еротичний масаж») */
function stem(alternatives) {
  return new RegExp(`${B}(?:${alternatives})`, 'iu');
}

// -------------------------------------------------------------------- rules
// scope: 'title' = only the name; 'text' = name + description (never address)

const CONTENT_RULES = [
  // 18+ / intimate (block)
  {
    code: 'adult_content',
    severity: 'block',
    scope: 'text',
    re: stem('erotic|еротичн|эротичес|эротичн|еротик|эротик|striptease|stripclub|strip club|стриптиз|bdsm|fetish|фетиш|проститут|brothel|порно|porn|мінет|минет|тантр|tantr|lingam|лінгам|вебкам|webcam'),
    label: 'контент 18+',
  },
  {
    code: 'adult_content',
    severity: 'block',
    scope: 'text',
    re: word('nuru|нуру|sex|секс|sexy|сексі|escort|ескорт\\p{L}*|эскорт\\p{L}*|еро|эро|body to body|body-to-body|b2b massage'),
    unless: /(?:^|[^\p{L}])ford\s+escort/iu,
    label: 'контент 18+',
  },
  {
    code: 'adult_content',
    severity: 'block',
    scope: 'text',
    re: /(?<![\p{N}])18\s*\+/u,
    label: 'позначка 18+',
  },
  // «інтим…»: block, but medical wording is only a review
  {
    code: 'adult_content',
    severity: 'block',
    scope: 'text',
    re: stem('інтим|интим'),
    downgradeIf: /інтимн\p{L}*\s+(?:гігієн|косметолог|пластик|гінеколог|відбілюв|епіляц|зон)|интимн\p{L}*\s+(?:гигиен|косметолог|пластик|гинеколог|отбелив|эпиляц|зон)/iu,
    label: 'інтим',
  },
  // weaker adult hints: review
  {
    code: 'adult_hint',
    severity: 'review',
    scope: 'title',
    re: stem('relax|релакс|body massage|body-massage|hostess|хостес'),
    label: 'relax / body massage в назві',
  },
  {
    code: 'adult_hint',
    severity: 'review',
    scope: 'title',
    re: word('ero|night club|nightclub|нічний клуб|ночной клуб|нічні клуби|ніч\\p{L}* клуб'),
    label: 'нічний клуб / подібне',
  },
  // gambling, pawn shops, micro-loans (block)
  {
    code: 'gambling_loans',
    severity: 'block',
    scope: 'text',
    re: stem('казино|casino|ігров\\p{L}* автомат|игров\\p{L}* автомат|букмекер|bookmaker|betting|лотере|poker|покер|ломбард|pawn|мікрозайм|микрозайм|мікрокредит|микрокредит|payday|швидк\\p{L}* кредит|быстр\\p{L}* кредит|швидк\\p{L}* позик|ставки на спорт'),
    label: 'казино / ломбард / мікрозайм',
  },
  {
    code: 'gambling_loans',
    severity: 'block',
    scope: 'text',
    re: word('займ|займи|позика|мфо|кредит до зарплати|до зарплати'),
    label: 'мікрозайм',
  },
  // alcohol / tobacco (block for shops, review for bars and vape)
  {
    code: 'alcohol_tobacco',
    severity: 'block',
    scope: 'text',
    re: stem('алкогол|алкомаркет|алко-маркет|тютюн|табак|табач|сигарет|tobacco|liquor|cigar'),
    label: 'алкоголь / тютюн',
  },
  {
    code: 'alcohol_tobacco',
    severity: 'review',
    scope: 'title',
    re: stem('vape|вейп|hookah|кальян|пивн|крафтов\\p{L}* пив|винотек|вино-?маркет|wine shop|wine bar|pub'),
    label: 'вейп / кальян / паб / вино',
  },
  // esoterica, fortune telling (review)
  {
    code: 'esoteric',
    severity: 'review',
    scope: 'text',
    re: stem('гадан|ворож|таро|tarot|астролог|екстрасенс|экстрасенс|ясновид|приворот|матриц\\p{L}* долі|матриц\\p{L}* судьбы|нумеролог|кармолог|карма|психік|psychic|fortune|оракул|езотер|эзотер|розклад\\p{L}* карт|расклад\\p{L}* карт'),
    label: 'езотерика / гадання',
  },
  // warehouses, dumps (review). Address counts for dumps.
  {
    code: 'not_a_service',
    severity: 'review',
    scope: 'title',
    re: word('склад|склади|warehouse|стоянка складу|звалище|звалища|свалка'),
    label: 'склад / звалище',
  },
];

const CONTENT_CODES = ['adult_content', 'adult_hint', 'gambling_loans', 'alcohol_tobacco', 'esoteric', 'not_a_service'];
const ALL_CODES = [
  ...CONTENT_CODES,
  'test_name',
  'category_mismatch',
  'business_status',
  'duplicate_name_address',
  'duplicate_name_nearby',
  'duplicate_phone',
];

const DUMP_IN_ADDRESS = stem('звалищ|свалк|сміттєзвалищ');

const TEST_TITLE_START = /^(?:test|тест|demo|демо)(?![\p{L}\p{N}])/iu;
const TEST_TITLE_COMPOUND = word('test|тест|demo|демо');
const TEST_COMPANION = word('qa|admin|biz|business|location|user|card|локація|картка|майстер|заклад');
const TEST_DRIVE = /(?:^|[^\p{L}])(?:тест[\s-]*драйв|test[\s-]*drive)/iu;
const TEST_JUNK = /^(?:asdf+|qwerty\p{L}*|lorem ipsum.*|xxx+|aaaa+|тест\s*\d*|test\s*\d*)$/iu;

// ------------------------------------------------------- category vs title hints
// A hint matches the TITLE; it lists the categories that make sense for it.
// A mismatch is reported only if none of the matched hints accepts the category.

const CATEGORY_HINTS = [
  {
    name: 'beauty',
    re: stem('епіляц|эпиляц|депіляц|шугар|манікюр|маникюр|педикюр|нігт|ногт|nail|барбер|barber|перукар|парикмахер|брів|бров|вій|ресниц|макіяж|макияж|татуаж|візаж|lash|стрижк|brow\\b'),
    cats: ['beauty'],
  },
  {
    name: 'cosmetology/massage',
    re: stem('косметолог|масаж|массаж|massage|спа\\b|spa\\b'),
    cats: ['beauty', 'medical', 'sport'],
  },
  {
    name: 'auto',
    re: stem('автосервіс|автосервис|шиномонтаж|шиномот|автомий|автомойк|car wash|carwash|детейлінг|detailing|евакуатор|автомайстерн|автостекл|автоскло|автоцентр|автомобіл'),
    cats: ['auto'],
  },
  {
    name: 'dental',
    re: stem('стоматолог|dental|dentist|ортодонт'),
    cats: ['medical'],
  },
  {
    name: 'clinic',
    re: stem('клінік|клиник|clinic'),
    cats: ['medical', 'beauty', 'pets'],
  },
  {
    name: 'pets',
    re: stem('груминг|грумінг|grooming|ветеринар|зоо'),
    cats: ['pets', 'medical'],
  },
  {
    name: 'fitness',
    re: stem('фітнес|фитнес|fitness|gym\\b|спортзал|йога|yoga|crossfit|кросфіт'),
    cats: ['sport'],
  },
  {
    name: 'education',
    re: stem('репетитор|дитячий садок|дитячий сад|english school|мовна школа|школа-садок|англійськ\\p{L}* мов'),
    cats: ['education'],
  },
  {
    name: 'school',
    re: word('школа|school'),
    cats: ['education', 'sport', 'auto', 'beauty', 'home'],
  },
  {
    name: 'repair',
    re: stem('ремонт телефон|ремонт мобіл|ремонт мобил|ремонт ноутбук|ремонт комп|ремонт пральн|ремонт стиральн|ремонт холодильн|ремонт взуття|ремонт обуви|ремонт годинник|ремонт часов|ремонт одягу|ремонт техніки|ремонт техники|ремонт побутов|ремонт бытов|ремонт электрон|ремонт електрон|сервісний центр|сервисный центр|service center|phone repair'),
    cats: ['repair', 'home'],
  },
  {
    name: 'home',
    re: stem('сантехнік|сантехник|електрик|электрик|кондиціонер|кондиционер|клінінг|клининг|прибиранн|уборк|домашн\\p{L}* майстер|майстер на годину|замк'),
    cats: ['home', 'repair', 'rental'],
  },
  {
    name: 'furniture',
    re: stem('меблі|мебель|меблев'),
    cats: ['furniture', 'home'],
  },
];

// «СТО» only counts in capitals (the word «сто» is also «100»)
const STO_CAPS = /(?<![\p{L}\p{N}])СТО(?![\p{L}\p{N}])/u;

// ------------------------------------------------------------ input handling

function num(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/** Accept a locations row (camelCase or snake_case) or an import_candidates row. */
function toScreeningInput(raw) {
  const x = raw || {};
  const description =
    x.text ||
    x.description ||
    x.verification?.description ||
    x.raw_payload?.description ||
    '';
  return {
    id: x.id == null ? '' : String(x.id),
    placeId: String(x.googlePlaceId || x.google_place_id || x.place_id || x.placeId || ''),
    title: String(x.title ?? x.proposed_title ?? ''),
    text: String(description || ''),
    address: String(x.address ?? x.proposed_address ?? ''),
    phone: String(x.phone ?? x.proposed_phone ?? ''),
    cat: String(x.cat ?? x.proposed_cat ?? '').trim(),
    lat: num(x.lat ?? x.proposed_lat),
    lng: num(x.lng ?? x.proposed_lng),
    businessStatus: String(x.businessStatus ?? x.business_status ?? '').trim(),
    deleted: Boolean(x.deleted || x.deletedAt || x.deleted_at),
  };
}

// --------------------------------------------------------------- duplicates

function titleKey(title) {
  return norm(title)
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function addressKey(address) {
  const a = norm(address)
    .replace(/\b\d{5}\b/g, ' ')
    .replace(/(?<![\p{L}\p{N}])(?:україна|украина|ukraine|київ|киев|kyiv|kiev|київська область|киевская область|коцюбинське|смт|м)(?![\p{L}\p{N}])/gu, ' ')
    .replace(/(?<![\p{L}\p{N}])(?:вулиця|вул|улица|ул|проспект|просп|пр-т|бульвар|бул|провулок|пров|шосе|street|st|avenue|ave)(?![\p{L}\p{N}])/gu, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
  // need a house number, otherwise «Київ, 02000» style addresses would collide
  if (!/\p{N}/u.test(a) || a.length < 6) return '';
  return a;
}

function haversineMeters(a, b) {
  if (a.lat == null || a.lng == null || b.lat == null || b.lng == null) return Infinity;
  const R = 6371000;
  const rad = (d) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

function phoneKey(phone) {
  const p = normalizePhone(phone);
  return p.replace(/\D/g, '').length >= 9 ? p : '';
}

/** Index existing locations once; reuse it for many screenLocation calls. */
function buildScreeningIndex(existing) {
  const byPhone = new Map();
  const byTitleAddress = new Map();
  const byTitle = new Map();
  const push = (map, key, value) => {
    if (!key) return;
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(value);
  };
  for (const raw of existing || []) {
    const e = toScreeningInput(raw);
    if (e.deleted) continue;
    const entry = { ...e, tKey: titleKey(e.title), aKey: addressKey(e.address) };
    push(byPhone, phoneKey(e.phone), entry);
    if (entry.tKey && entry.aKey) push(byTitleAddress, `${entry.tKey}|${entry.aKey}`, entry);
    push(byTitle, entry.tKey, entry);
  }
  return { byPhone, byTitleAddress, byTitle };
}

const CHAIN_DISTANCE_METERS = 1500;

function isSelf(input, other) {
  if (input.id && other.id && input.id === other.id) return true;
  if (input.placeId && other.placeId && input.placeId === other.placeId) return true;
  return false;
}

// ------------------------------------------------------------------ the core

function pushReason(list, reason) {
  if (!list.some((r) => r.code === reason.code && r.severity === reason.severity)) list.push(reason);
}

function screenContent(input, reasons, skip) {
  const title = input.title;
  const full = `${input.title}\n${input.text}`;
  for (const rule of CONTENT_RULES) {
    if (skip.has(rule.code)) continue;
    const haystack = rule.scope === 'title' ? title : full;
    const m = haystack.match(rule.re);
    if (!m) continue;
    if (rule.unless && rule.unless.test(haystack)) continue;
    let severity = rule.severity;
    if (rule.downgradeIf && rule.downgradeIf.test(haystack)) severity = 'review';
    pushReason(reasons, {
      code: rule.code,
      severity,
      message: `${rule.label}: «${m[0].trim()}»`,
      match: m[0].trim(),
    });
  }
  if (!skip.has('not_a_service') && DUMP_IN_ADDRESS.test(input.address)) {
    const m = input.address.match(DUMP_IN_ADDRESS);
    pushReason(reasons, {
      code: 'not_a_service',
      severity: 'review',
      message: `звалище в адресі: «${m[0]}»`,
      match: m[0],
    });
  }
}

function screenTestName(input, reasons, skip) {
  if (skip.has('test_name')) return;
  const title = input.title.trim();
  if (!title) return;
  if (TEST_DRIVE.test(title)) return;
  const startsWithTest = TEST_TITLE_START.test(title);
  const shortName = title.split(/\s+/).length <= 3;
  if (TEST_JUNK.test(title) || (startsWithTest && (shortName || TEST_COMPANION.test(title)))) {
    pushReason(reasons, {
      code: 'test_name',
      severity: 'block',
      message: `тестова назва: «${title}»`,
      match: title,
    });
    return;
  }
  const m = title.match(TEST_TITLE_COMPOUND);
  if (m) {
    const severity = TEST_COMPANION.test(title) ? 'block' : 'review';
    pushReason(reasons, {
      code: 'test_name',
      severity,
      message: `схоже на тестову назву: «${m[0]}»`,
      match: m[0],
    });
  }
}

function screenCategory(input, reasons, skip) {
  if (skip.has('category_mismatch') || !input.cat) return;
  const matched = [];
  for (const hint of CATEGORY_HINTS) {
    if (hint.re.test(input.title)) matched.push(hint);
  }
  if (STO_CAPS.test(input.title)) matched.push({ name: 'СТО', cats: ['auto'] });
  if (!matched.length) return;
  if (matched.some((h) => h.cats.includes(input.cat))) return;
  const expected = [...new Set(matched.flatMap((h) => h.cats))];
  pushReason(reasons, {
    code: 'category_mismatch',
    severity: 'review',
    message: `категорія «${input.cat}» не пасує до назви (очікується: ${expected.join(' / ')})`,
    expected,
  });
}

function screenBusinessStatus(input, reasons, skip) {
  if (skip.has('business_status') || !input.businessStatus) return;
  const status = input.businessStatus.toUpperCase();
  if (status === 'OPERATIONAL') return;
  pushReason(reasons, {
    code: 'business_status',
    severity: status === 'CLOSED_PERMANENTLY' ? 'block' : 'review',
    message: `статус закладу: ${input.businessStatus}`,
    match: input.businessStatus,
  });
}

function screenDuplicates(input, index, reasons, skip) {
  if (!index) return;
  const tKey = titleKey(input.title);
  const aKey = addressKey(input.address);

  if (!skip.has('duplicate_name_address') && tKey && aKey) {
    const hit = (index.byTitleAddress.get(`${tKey}|${aKey}`) || []).find((o) => !isSelf(input, o));
    if (hit) {
      pushReason(reasons, {
        code: 'duplicate_name_address',
        severity: 'block',
        message: `дубль за назвою й адресою: ${hit.id}`,
        otherId: hit.id,
      });
    }
  }

  if (!skip.has('duplicate_name_nearby') && tKey && input.lat != null) {
    const hit = (index.byTitle.get(tKey) || []).find(
      (o) => !isSelf(input, o) && haversineMeters(input, o) < 100
    );
    if (hit) {
      pushReason(reasons, {
        code: 'duplicate_name_nearby',
        severity: 'block',
        message: `та сама назва поруч (<100 м): ${hit.id}`,
        otherId: hit.id,
      });
    }
  }

  const pKey = phoneKey(input.phone);
  if (!skip.has('duplicate_phone') && pKey) {
    const hits = (index.byPhone.get(pKey) || []).filter((o) => !isSelf(input, o));
    for (const o of hits) {
      const dist = haversineMeters(input, o);
      const sameTitle = Boolean(o.tKey) && o.tKey === tKey;
      const sameAddress = Boolean(aKey) && aKey === o.aKey;
      const addressUnknown = !aKey || !o.aKey;
      if (dist < 150 || sameAddress || (sameTitle && addressUnknown)) {
        // same phone and the same place: a real duplicate
        pushReason(reasons, {
          code: 'duplicate_phone',
          severity: 'block',
          message: `той самий телефон і те саме місце: ${o.id}`,
          otherId: o.id,
        });
        break;
      }
      // Same phone far away is normally a chain with several branches: only flag
      // when the points are close enough to be one business listed twice.
      if (dist < CHAIN_DISTANCE_METERS || dist === Infinity) {
        pushReason(reasons, {
          code: 'duplicate_phone',
          severity: 'review',
          message: `телефон уже є в ${o.id} (${Number.isFinite(dist) ? Math.round(dist) + ' м' : 'відстань невідома'}), можливо філія`,
          otherId: o.id,
        });
        break;
      }
    }
  }
}

/**
 * @param {object} raw location or import_candidates row
 * @param {object} [ctx]
 * @param {Array}  [ctx.existing] live locations to check duplicates against
 * @param {object} [ctx.index]    result of buildScreeningIndex(existing), faster for batches
 * @param {Array<string>} [ctx.skip] reason codes to ignore (e.g. ['test_name'] for admin QA)
 * @param {Array<string>} [ctx.only] check only these reason codes (e.g. CONTENT_CODES when a master edits a card)
 */
function screenLocation(raw, ctx = {}) {
  const input = toScreeningInput(raw);
  const skip = new Set(ctx.skip || []);
  if (Array.isArray(ctx.only)) {
    for (const code of ALL_CODES) if (!ctx.only.includes(code)) skip.add(code);
  }
  const reasons = [];
  screenContent(input, reasons, skip);
  screenTestName(input, reasons, skip);
  screenCategory(input, reasons, skip);
  screenBusinessStatus(input, reasons, skip);
  const index = ctx.index || (ctx.existing ? buildScreeningIndex(ctx.existing) : null);
  screenDuplicates(input, index, reasons, skip);

  let verdict = 'ok';
  if (reasons.some((r) => r.severity === 'block')) verdict = 'block';
  else if (reasons.length) verdict = 'review';
  return { verdict, reasons, codes: [...new Set(reasons.map((r) => r.code))] };
}

/** Small JSON-safe summary to store next to a candidate (verification.screening). */
function screeningSummary(result) {
  return {
    verdict: result.verdict,
    reasons: result.reasons.map((r) => ({
      code: r.code,
      severity: r.severity,
      message: r.message,
      ...(r.otherId ? { otherId: r.otherId } : {}),
    })),
  };
}

function screeningReasonText(result) {
  return result.reasons.map((r) => `${r.code}: ${r.message}`).join('; ');
}

module.exports = {
  screenLocation,
  buildScreeningIndex,
  toScreeningInput,
  screeningSummary,
  screeningReasonText,
  CONTENT_CODES,
  ALL_CODES,
  // exported for tests
  _internals: { norm, titleKey, addressKey, phoneKey, haversineMeters },
};

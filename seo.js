'use strict';

const claimInvite = require('./claim-invite.js');
const { disclaimerFor } = require('./service-taxonomy.js');

function siteBaseUrl() {
  return String(process.env.PUBLIC_BASE_URL || 'https://www.mapfix.com.ua').replace(/\/$/, '');
}

function stripHeadingDecor(name) {
  return String(name || '')
    .replace(/^[^\p{L}\p{N}]+/u, '')
    .trim();
}

function clipMeta(text, max) {
  const s = String(text || '')
    .replace(/\s+/g, ' ')
    .trim();
  if (s.length <= max) return s;
  return s.slice(0, Math.max(1, max - 1)).replace(/\s+\S*$/, '').trim() + '…';
}

function escapeHtmlAttr(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function disclaimerCat(landing, data) {
  if (landing?.cat) return landing.cat;
  if (!landing?.loc) return '';
  const loc = (data?.mockLocations || []).find((row) => row && row.id === landing.loc);
  return loc?.cat || '';
}

function disclaimerParagraph(cat) {
  const text = disclaimerFor(cat);
  if (!text) return '';
  return `<p class="service-disclaimer">${escapeHtml(text)}</p>`;
}

function escapeHtml(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function xmlEscape(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

const KNOWN_CATS = [
  'beauty',
  'auto',
  'repair',
  'pets',
  'home',
  'education',
  'sport',
  'rental',
  'medical',
  'food',
  'furniture',
  'legal',
  'it',
  'events',
  'moving',
];

const SEO_AREAS = {
  sviatoshyn: { key: 'sviatoshyn', name: 'Святошин', on: 'Святошині', lat: 50.4574, lng: 30.3553 },
  svyatoshyn: { key: 'sviatoshyn', name: 'Святошин', on: 'Святошині', lat: 50.4574, lng: 30.3553 },
  borshchahivka: { key: 'borshchahivka', name: 'Борщагівка', on: 'Борщагівці', lat: 50.4378, lng: 30.338 },
  borschagivka: { key: 'borshchahivka', name: 'Борщагівка', on: 'Борщагівці', lat: 50.4378, lng: 30.338 },
  akademmistechko: { key: 'akademmistechko', name: 'Академмістечко', on: 'Академмістечку', lat: 50.4655, lng: 30.355 },
  kotsiubynske: { key: 'kotsiubynske', name: 'Коцюбинське', on: 'Коцюбинському', at: 'у Коцюбинському', lat: 50.4906, lng: 30.3347 },
  kotsyubynske: { key: 'kotsiubynske', name: 'Коцюбинське', on: 'Коцюбинському', at: 'у Коцюбинському', lat: 50.4906, lng: 30.3347 },
  kotsiubinske: { key: 'kotsiubynske', name: 'Коцюбинське', on: 'Коцюбинському', at: 'у Коцюбинському', lat: 50.4906, lng: 30.3347 },
  vynohradar: { key: 'vynohradar', name: 'Виноградар', on: 'Виноградарі', genitive: 'Виноградаря', lat: 50.509, lng: 30.424 },
};

const SITEMAP_AREAS = ['sviatoshyn', 'borshchahivka', 'akademmistechko', 'kotsiubynske', 'vynohradar'];

/** Radius around each SEO_AREAS centre. A card inside several radii is listed only on the nearest one. */
const AREA_RADIUS_KM = {
  sviatoshyn: 2,
  borshchahivka: 3.5,
  akademmistechko: 1.5,
  kotsiubynske: 3,
  vynohradar: 2,
};

/**
 * Address text that places a card in a district even when another centre is closer.
 * Борщагівка is the locality word (Борщагівка, Микільська Борщагівка, на Борщагівці).
 * The stem борщаг also matches вул. Борщагівська in central Kyiv, so it is not used.
 */
const AREA_ADDRESS_RE = {
  sviatoshyn: /святошин/i,
  borshchahivka: /борщагів(?:к|ц)/i,
  akademmistechko: /академмістеч/i,
  kotsiubynske: /коцюбин/i,
  vynohradar: /виноградар/i,
};

const LISTING_PAGE_SIZE = 24;

/**
 * Seeded placeholder businesses (fake phones and ratings). They stay in the database
 * and the admin panel. Remove an id here to show that card on the public site again.
 * A location is also hidden when demo, isDemo, placeholder, or hiddenFromPublic is true.
 */
const DEMO_LOCATION_IDS = new Set([
  'loc-top-tyres',
  'loc-auto-diagnostics',
  'loc-home-master',
  'loc-english-school',
  'loc-clean-car',
  'loc-pet-groom',
  'loc-nail-studio',
  'loc-barber-kyiv',
  'loc-football-arena',
  'loc-shoe-master',
]);

const PATH_ALIASES = {
  santekhnik: { cat: 'home', sub: 'plumber' },
  santehnik: { cat: 'home', sub: 'plumber' },
  elektrik: { cat: 'home', sub: 'electrician' },
  elektryk: { cat: 'home', sub: 'electrician' },
  'majster-dodomu': { cat: 'home', sub: 'handyman' },
  'cholovik-na-godynu': { cat: 'home', sub: 'handyman' },
  shynomontazh: { cat: 'auto', sub: 'tyres' },
  shinmontazh: { cat: 'auto', sub: 'tyres' },
  sto: { cat: 'auto' },
  avtoservis: { cat: 'auto' },
  manikiur: { cat: 'beauty' },
  barbershop: { cat: 'beauty' },
  'salon-krasy': { cat: 'beauty' },
  'remont-tehniky': { cat: 'repair' },
};

const PRIORITY_SUBS = [
  { cat: 'home', sub: 'plumber' },
  { cat: 'home', sub: 'electrician' },
  { cat: 'home', sub: 'handyman' },
  { cat: 'auto', sub: 'tyres' },
  { cat: 'auto', sub: 'auto_repair' },
  { cat: 'auto', sub: 'auto_electric' },
  { cat: 'auto', sub: 'wash' },
  { cat: 'beauty', sub: 'nails' },
  { cat: 'beauty', sub: 'barber' },
  { cat: 'beauty', sub: 'hair' },
  { cat: 'beauty', sub: 'massage' },
  { cat: 'home', sub: 'cleaning' },
  { cat: 'home', sub: 'locksmith' },
  { cat: 'repair', sub: 'appliances' },
  { cat: 'repair', sub: 'phones' },
  { cat: 'pets', sub: 'grooming' },
  { cat: 'medical', sub: 'dentistry' },
  { cat: 'home', sub: 'ac_climate' },
  { cat: 'repair', sub: 'computers' },
  { cat: 'beauty', sub: 'brows' },
  { cat: 'beauty', sub: 'depilation' },
  { cat: 'legal', sub: 'notary' },
  { cat: 'legal', sub: 'lawyer' },
  { cat: 'legal', sub: 'accountant' },
  { cat: 'food', sub: 'cakes' },
  { cat: 'events', sub: 'photo_video' },
  { cat: 'education', sub: 'creative' },
];

/** Live cards still carry a few legacy subcategory keys. Canonical ASCII slug wins. */
const SUB_KEY_ALIASES = {
  'repair/ремонт_електроприладів': 'appliances',
  'legal/accounting': 'accountant',
  'events/photo': 'photo_video',
};

function canonicalSubKey(cat, sub) {
  const key = `${cat || ''}/${sub || ''}`;
  return SUB_KEY_ALIASES[key] || String(sub || '');
}

function subKeysMatch(cat, landingSub, locSubs) {
  const wanted = canonicalSubKey(cat, landingSub);
  return (Array.isArray(locSubs) ? locSubs : []).some((sub) => canonicalSubKey(cat, sub) === wanted);
}

/** A district listing needs at least this many cards to be indexed and listed in the sitemap. */
const MIN_AREA_LISTING = 2;

/** Adult services live inside a normal subcategory as hidden items, not as their own landing. */
const DISCREET_SUBS = new Set();
const DISCREET_SERVICE_NAMES = new Set(['Еротичний масаж', 'Nuru масаж', 'Body massage']);
const DISCREET_TITLE_RE = /еротичн|эротичес|erotic|\bnuru\b|\bнуру\b|body\s*[- ]?massage/i;

/** Retired category/sub URLs from PR #56. There is no service-level route, so they 301 to the card. */
const RETIRED_PATH_REDIRECTS = {
  '/kyiv/beauty/erotic_massage': '/p/loc-imp-5c17c2ba',
  '/kyiv/erotychnyi-masazh': '/p/loc-imp-5c17c2ba',
  '/kyiv/erotychnyy-masazh': '/p/loc-imp-5c17c2ba',
  '/kyiv/erotic-massage': '/p/loc-imp-5c17c2ba',
  '/kyiv/kotsiubynske/beauty/erotic_massage': '/p/loc-imp-5c17c2ba',
};

function retiredPathRedirect(pathname) {
  const path = normalizePath(pathname);
  if (RETIRED_PATH_REDIRECTS[path]) return RETIRED_PATH_REDIRECTS[path];
  const parts = splitPath(path);
  if (parts[0] !== 'kyiv' && parts[0] !== 'kiev') return '';
  const area = resolveAreaKey(parts[1]);
  const cat = area ? parts[2] : parts[1];
  const sub = area ? parts[3] : parts[2];
  if (!cat || !sub) return '';
  const canon = canonicalSubKey(cat, sub);
  if (!canon || canon === sub) return '';
  return canonicalPath({ area, cat, sub: canon });
}

function discreetSubKey(cat, sub) {
  return `${cat || ''}/${sub || ''}`;
}

function isDiscreetSub(cat, sub) {
  return DISCREET_SUBS.has(discreetSubKey(cat, sub));
}

function isDiscreetServiceName(name) {
  return DISCREET_SERVICE_NAMES.has(String(name || '').trim());
}

function isDiscreetCatalogItem(item) {
  return Boolean(item && item.discreet) || isDiscreetServiceName(item && item.name);
}

function locationServiceNames(loc) {
  const names = [];
  const prices = loc && loc.prices && typeof loc.prices === 'object' && !Array.isArray(loc.prices) ? loc.prices : null;
  if (prices) {
    for (const key of Object.keys(prices)) {
      const name = String(key || '').trim();
      if (name) names.push(name);
    }
  }
  const listed = loc && Array.isArray(loc.services) ? loc.services : [];
  for (const row of listed) {
    const name = String(row || '').trim();
    if (name) names.push(name);
  }
  return names;
}

function discreetServiceLabel(loc, catalog) {
  for (const name of locationServiceNames(loc)) {
    if (isDiscreetServiceName(name)) return name;
  }
  const cat = loc?.cat;
  for (const sub of Array.isArray(loc?.subcats) ? loc.subcats : []) {
    const items = catalog?.[cat]?.subcats?.[sub]?.items || [];
    for (const item of items) {
      if (isDiscreetCatalogItem(item) && locationServiceNames(loc).includes(String(item.name || '').trim())) {
        return String(item.name).trim();
      }
    }
  }
  if (DISCREET_TITLE_RE.test(String(loc?.title || ''))) return 'Еротичний масаж';
  return '';
}

function locationIsDiscreet(loc) {
  if (!loc) return false;
  if (discreetServiceLabel(loc, null)) return true;
  const cat = loc.cat;
  return (Array.isArray(loc.subcats) ? loc.subcats : []).some((sub) => isDiscreetSub(cat, sub));
}

function listingAllowsDiscreet(landing) {
  // Only the card itself may show a discreet service. No separate subcategory landing.
  return Boolean(landing?.loc);
}

function cardServiceLabel(loc, catalog) {
  return discreetServiceLabel(loc, catalog) || tidyCardTitle(businessKind(loc, catalog)) || 'Послуга';
}

function simpleSubCopy(name, task, keywords) {
  return {
    name,
    task,
    h1: (p) => `${name}${p}`,
    title: (p) => `${name}${p} — ${task} | Mapfix`,
    description: (p) =>
      `${name}${p}: ${task}. Дивіться майстрів на карті Mapfix, графік і телефон — дзвоніть напряму, без комісії.`,
    keywords,
  };
}

const CAT_COPY = {
  home: {
    h1: (p) => `Сантехнік і майстер додому${p}`,
    title: (p) => `Сантехнік і майстер додому${p} | Mapfix`,
    description: (p) =>
      `Сантехнік, електрик і майстер додому${p}. Без комісій — дивіться графік, ціни й телефонуйте напряму на карті Mapfix.`,
    keywords: 'сантехнік Київ, майстер додому, електрик Київ, ремонт квартири, сантехнік поруч',
  },
  auto: {
    h1: (p) => `СТО, шиномонтаж і автосервіс${p}`,
    title: (p) => `СТО, шиномонтаж і автосервіс${p} | Mapfix`,
    description: (p) =>
      `Автосервіс, шиномонтаж і СТО${p}. Порівняйте майстрів на карті й зателефонуйте без комісії посередника.`,
    keywords: 'СТО Київ, шиномонтаж, автосервіс, ремонт авто, Mapfix',
  },
  repair: {
    h1: (p) => `Ремонт техніки${p}`,
    title: (p) => `Ремонт техніки${p} — майстри на карті | Mapfix`,
    description: (p) =>
      `Ремонт побутової техніки${p}. Знайдіть майстра поруч, перегляньте відгуки й замовте послугу на Mapfix.`,
    keywords: 'ремонт техніки Київ, майстер з ремонту, ремонт холодильника, Mapfix',
  },
  beauty: {
    h1: (p) => `Салони краси та майстри${p}`,
    title: (p) => `Салони краси, манікюр, барбер${p} | Mapfix`,
    description: (p) =>
      `Манікюр, барбершоп і салони краси${p}. Оберіть майстра на карті Mapfix без комісій.`,
    keywords: 'манікюр Київ, барбершоп, салон краси, перукар, Mapfix',
  },
  pets: {
    h1: (p) => `Грумінг і ветеринар${p}`,
    title: (p) => `Грумінг, ветклініка${p} | Mapfix`,
    description: (p) => `Грумінг і ветеринарні послуги${p}. Оберіть майстра на карті Mapfix без комісій.`,
    keywords: 'грумінг Київ, ветеринар, стрижка собак, Mapfix',
  },
  education: {
    h1: (p) => `Репетитори та школи${p}`,
    title: (p) => `Репетитори, курси${p} | Mapfix`,
    description: (p) => `Репетитори, курси й школи${p}. Порівняйте на карті Mapfix і зателефонуйте напряму.`,
    keywords: 'репетитор Київ, курси, школа, Mapfix',
  },
  sport: {
    h1: (p) => `Спорт і тренери${p}`,
    title: (p) => `Спортзал, тренер${p} | Mapfix`,
    description: (p) => `Спортзали, тренери й секції${p}. Знайдіть поруч на карті Mapfix.`,
    keywords: 'спортзал Київ, тренер, фітнес, Mapfix',
  },
  rental: {
    h1: (p) => `Оренда інструменту${p}`,
    title: (p) => `Оренда інструменту${p} | Mapfix`,
    description: (p) => `Оренда інструменту та техніки${p}. Дивіться на карті Mapfix і телефонуйте без комісії.`,
    keywords: 'оренда інструменту Київ, прокат, Mapfix',
  },
  medical: {
    h1: (p) => `Стоматологія та медичні послуги${p}`,
    title: (p) => `Стоматологія та медичні послуги${p} | Mapfix`,
    description: (p) =>
      `Стоматологія та медичні послуги${p}. Оберіть клініку на карті Mapfix і телефонуйте напряму, без комісії.`,
    keywords: 'стоматологія Київ, стоматолог, медичні послуги, стоматологічна клініка, Mapfix',
  },
  food: {
    h1: (p) => `Їжа поруч${p}`,
    title: (p) => `Їжа та заклади${p} | Mapfix`,
    description: (p) => `Заклади харчування${p} на карті Mapfix. Телефонуйте напряму, без комісій.`,
    keywords: 'їжа Київ, кафе, Mapfix',
  },
  furniture: {
    h1: (p) => `Меблі на замовлення${p}`,
    title: (p) => `Меблі, збірка меблів${p} | Mapfix`,
    description: (p) => `Збірка й виготовлення меблів${p}. Майстри на карті Mapfix без комісії посередника.`,
    keywords: 'збірка меблів Київ, меблі на замовлення, Mapfix',
  },
  legal: {
    h1: (p) => `Нотаріус, юрист і адвокат${p}`,
    title: (p) => `Нотаріус, юрист і адвокат${p} | Mapfix`,
    description: (p) => `Нотаріуси, юристи й адвокати${p}. Контакти на карті Mapfix, дзвінок напряму.`,
    keywords: 'нотаріус Київ, юрист, адвокат, Mapfix',
  },
  it: {
    h1: (p) => `IT послуги${p}`,
    title: (p) => `IT послуги${p} | Mapfix`,
    description: (p) => `Налаштування компʼютера, Wi-Fi і сайтів${p}. Майстри на карті Mapfix.`,
    keywords: 'системний адміністратор Київ, налаштування wifi, Mapfix',
  },
  events: {
    h1: (p) => `Фото, музика і свята${p}`,
    title: (p) => `Фото, музика і свята${p} | Mapfix`,
    description: (p) => `Фотограф, ведучий і музиканти${p}. Контакти на карті Mapfix.`,
    keywords: 'фотограф Київ, ведучий, музикант, Mapfix',
  },
  moving: {
    h1: (p) => `Вантажники і переїзд${p}`,
    title: (p) => `Вантажники і переїзд${p} | Mapfix`,
    description: (p) => `Вантажники, переїзд і вивіз меблів${p}. Телефонуйте напряму з карти Mapfix.`,
    keywords: 'вантажники Київ, переїзд, вивіз меблів, Mapfix',
  },
};

const SUB_COPY = {
  'home/plumber': {
    name: 'Сантехнік',
    task: 'засмічення, змішувач, унітаз, підключення техніки',
    h1: (p) => `Сантехнік${p}`,
    title: (p) => `Сантехнік${p} — виклик майстра | Mapfix`,
    description: (p) =>
      `Сантехнік${p}: засмічення, змішувач, унітаз, підключення техніки. Дивіться майстрів на карті й телефонуйте без комісії.`,
    keywords: 'сантехнік Київ, виклик сантехніка, засмічення, сантехнік поруч',
  },
  'home/electrician': {
    name: 'Електрик',
    task: 'розетка, люстра, проводка, електрощит',
    h1: (p) => `Електрик${p}`,
    title: (p) => `Електрик${p} — розетка, щиток, люстра | Mapfix`,
    description: (p) =>
      `Електрик${p}: розетка, люстра, проводка, електрощит. Порівняйте майстрів на карті Mapfix і зателефонуйте напряму.`,
    keywords: 'електрик Київ, виклик електрика, розетка, проводка',
  },
  'home/handyman': {
    name: 'Майстер на годину',
    task: 'полиця, телевізор, дрібний ремонт',
    h1: (p) => `Майстер на годину${p}`,
    title: (p) => `Майстер на годину${p} — дрібний ремонт | Mapfix`,
    description: (p) =>
      `Чоловік на годину${p}: полиця, телевізор, дрібний ремонт. Без комісій — телефонуйте майстру з карти Mapfix.`,
    keywords: 'майстер на годину Київ, дрібний ремонт, чоловік на годину',
  },
  'auto/tyres': {
    name: 'Шиномонтаж',
    task: 'сезонна заміна, балансування',
    h1: (p) => `Шиномонтаж${p}`,
    title: (p) => `Шиномонтаж${p} — заміна шин | Mapfix`,
    description: (p) =>
      `Шиномонтаж${p}: сезонна заміна, балансування. Оберіть сервіс на карті Mapfix і запишіться без комісії.`,
    keywords: 'шиномонтаж Київ, заміна шин, балансування, шиномонтаж поруч',
  },
};

Object.assign(SUB_COPY, {
  'auto/auto_repair': simpleSubCopy('СТО і ремонт авто', 'ходова, двигун, ТО', 'СТО, ремонт авто, автосервіс поруч'),
  'auto/auto_electric': simpleSubCopy('Автоелектрик', 'генератор, стартер, проводка', 'автоелектрик, ремонт генератора, стартер'),
  'auto/wash': simpleSubCopy('Автомийка', 'мийка кузова й салону', 'автомийка, мийка авто поруч'),
  'beauty/nails': simpleSubCopy('Манікюр', 'манікюр, педикюр, нарощування', 'манікюр, педикюр, майстер манікюру поруч'),
  'beauty/barber': simpleSubCopy('Барбершоп', 'чоловіча стрижка й борода', 'барбершоп, чоловіча стрижка, чоловіча перукарня, перукар, барбер'),
  'beauty/hair': simpleSubCopy('Перукарня', 'стрижки, фарбування, укладка', 'перукарня, перукар, стрижка, жіноча стрижка поруч'),
  'beauty/massage': simpleSubCopy('Масаж', 'класичний і лікувальний масаж', 'масаж, масажист поруч'),
  'home/cleaning': simpleSubCopy('Прибирання', 'квартири, після ремонту, вікна', 'прибирання квартири, клінінг'),
  'home/locksmith': simpleSubCopy('Відкриття і заміна замків', 'аварійне відкриття, заміна личинки', 'відкрити замок, заміна замка'),
  'repair/appliances': simpleSubCopy('Ремонт побутової техніки', 'пральна машина, холодильник, плита', 'ремонт пральної машини, ремонт холодильника'),
  'repair/phones': simpleSubCopy('Ремонт телефонів', 'екран, батарея, роз\'єм', 'ремонт телефонів, заміна екрана'),
  'repair/shoes': simpleSubCopy('Ремонт взуття', 'набійки, підошва, блискавка', 'ремонт взуття, заміна набійок, ремонт сумок'),
  'repair/keys': simpleSubCopy('Виготовлення ключів', 'дублікати, домофонні й чип-ключі', 'виготовлення ключів, дублікат ключа'),
  'beauty/cosmetology': simpleSubCopy('Косметолог', 'чистка обличчя, пілінг, догляд', 'косметолог, чистка обличчя, пілінг'),
  'beauty/makeup': simpleSubCopy('Макіяж', 'денний, вечірній, весільний', 'макіяж, візажист, весільний макіяж'),
  'sport/fitness': simpleSubCopy('Фітнес і йога', 'тренування, абонемент, йога', 'фітнес, йога, тренер, спортзал'),
  'home/renovation': simpleSubCopy('Ремонт квартир', 'шпалери, плитка, фарбування, гіпсокартон', 'ремонт квартири, укладання плитки, шпалери'),
  'home/gas_appliances': simpleSubCopy(
    'Ремонт газових котлів і колонок',
    'газовий котел, колонка, плита',
    'ремонт газового котла, ремонт газової колонки, газова плита'
  ),
  'pets/grooming': simpleSubCopy('Грумінг', 'стрижка й догляд за тваринами', 'грумінг, стрижка собак'),
  'medical/dentistry': {
    name: 'Стоматологія',
    task: 'консультація, чистка зубів, пломба, відбілювання',
    h1: (p) => `Стоматологія${p}`,
    title: (p) => `Стоматологія${p} — стоматолог поруч | Mapfix`,
    description: (p) =>
      `Стоматологія${p}: консультація, чистка зубів, пломба, відбілювання. Оберіть стоматолога на карті Mapfix і зателефонуйте напряму, без комісії.`,
    keywords: 'стоматолог Київ, стоматологія Коцюбинське, чистка зубів, пломба, стоматолог поруч',
  },
  'home/ac_climate': {
    h1: (p) => `Ремонт і встановлення кондиціонерів${p}`,
    title: (p) => `Ремонт і встановлення кондиціонерів${p} | Mapfix`,
    description: (p) =>
      `Ремонт і встановлення кондиціонерів${p}: монтаж спліт-системи, чистка і заправка фреону. Дивіться майстрів на карті Mapfix і телефонуйте без комісії.`,
    keywords: 'ремонт кондиціонерів Київ, встановлення кондиціонера, заправка фреону, кондиціонер поруч',
  },
  'repair/computers': {
    h1: (p) => `Ремонт комп'ютерів і ноутбуків${p}`,
    title: (p) => `Ремонт комп'ютерів і ноутбуків${p} | Mapfix`,
    description: (p) =>
      `Ремонт комп'ютерів і ноутбуків${p}: діагностика, чистка, встановлення Windows, заміна диска. Оберіть майстра на карті Mapfix і зателефонуйте напряму.`,
    keywords: 'ремонт комп\'ютерів Київ, ремонт ноутбуків, чистка ноутбука, ремонт комп\'ютера',
  },
  'beauty/brows': {
    h1: (p) => `Брови: корекція, ламінування${p}`,
    title: (p) => `Брови${p}: корекція, ламінування | Mapfix`,
    description: (p) =>
      `Корекція, ламінування і фарбування брів${p}. Нарощування вій — на карті Mapfix, телефонуйте майстру напряму, без комісії.`,
    keywords: 'брови Київ, корекція брів, ламінування брів, нарощування вій',
  },
  'beauty/depilation': {
    h1: (p) => `Депіляція та епіляція${p}`,
    title: (p) => `Депіляція та епіляція${p} | Mapfix`,
    description: (p) =>
      `Депіляція та епіляція${p}: шугаринг, віск і лазер. Запишіться до майстра на карті Mapfix без комісії посередника.`,
    keywords: 'депіляція Київ, епіляція, шугаринг, лазерна епіляція',
  },
  'legal/notary': simpleSubCopy('Нотаріус', 'довіреність, заповіт, спадщина, засвідчення', 'нотаріус, нотаріальна контора'),
  'legal/lawyer': simpleSubCopy('Юрист і адвокат', 'консультація, договір, захист у справі', 'юрист, адвокат, юридична консультація'),
  'legal/insurance': simpleSubCopy('Страховий агент', 'поліс, КАСКО, страхування майна', 'страховий агент, страховка'),
  'legal/accountant': simpleSubCopy('Бухгалтер', 'ФОП, звітність, податки', 'бухгалтер, бухгалтерські послуги, ФОП'),
  'food/cakes': simpleSubCopy('Торти на замовлення', 'торт, бенто, весільний і дитячий торт', 'торт на замовлення, торти'),
  'events/photo_video': simpleSubCopy('Фотограф і відеограф', 'фотосесія, весілля, відеозйомка', 'фотограф, відеограф, фотосесія'),
  'education/creative': simpleSubCopy('Творчі заняття', 'малювання, музика, вокал, гітара', 'творча студія, малювання, музична школа'),
});

/** Unique intro and FAQ. District pages stay local; a plain city category page reuses the same questions with «у Києві». */
function areaServiceContent(seo, landing, listing) {
  if (!landing.cat) return null;
  const cityOnly = !landing.area;
  const area = cityOnly ? null : SEO_AREAS[resolveAreaKey(landing.area)];
  if (!cityOnly && !area) return null;
  const name = seo.h1.replace(placeBit(cityOnly ? '' : landing.area), '').trim() || seo.h1;
  const lower = name.charAt(0).toLowerCase() + name.slice(1);
  const count = listing.filtered.length;
  const tail =
    'Номери телефонів, адреси й маршрут є на картці кожного майстра. Ви домовляєтесь напряму, Mapfix не бере комісії.';
  const priceAnswer =
    'Ціни встановлює сам майстер. Якщо прайс є, він видно на картці; якщо ні, уточнюйте телефоном. Mapfix не додає націнки.';
  const joinAnswer =
    'Зареєструйтесь безкоштовно на mapfix.com.ua/register.html?role=provider і додайте картку з адресою, телефоном і прайсом. Якщо ваш заклад уже є на карті, відкрийте картку й підтвердіть її своїм номером.';
  const where = cityOnly ? 'у Києві' : areaAt(area.key);
  let intro;
  let countSentence;
  if (count === 0) {
    intro = `${name} ${where}: поки що на Mapfix немає карток за цим запитом. Якщо ви надаєте цю послугу, додайте картку безкоштовно: клієнти телефонуватимуть вам напряму.`;
    countSentence = 'Поки що карток за цим запитом немає.';
  } else if (cityOnly) {
    intro = `${name} ${where}: ${count} ${placesWord(count)} на карті. ${tail}`;
    countSentence = `Тут зібрано ${count} ${placesWord(count)} у Києві.`;
  } else {
    const radius = AREA_RADIUS_KM[area.key];
    intro = `${name} ${where}: ${count} ${placesWord(count)} у радіусі близько ${radius} км від центру району ${area.name}. ${tail}`;
    countSentence = `Тут зібрано ${count} ${placesWord(count)} саме ${where}.`;
  }
  const whereFind = where;
  const offerWhere = where;
  const faq = [
    {
      q: `Як швидко знайти: ${lower} ${whereFind}?`,
      a: `Відкрийте цю сторінку або карту Mapfix з фільтром «${name}», оберіть найближчого майстра й зателефонуйте з картки. ${countSentence}`,
    },
    ...naturalFaqRows({ name, where, list: listing.filtered, topicKey: priceTopicKey(landing) }),
    {
      q: 'Скільки коштують послуги?',
      a: priceAnswer,
    },
    {
      q: `Я надаю послугу «${lower}» ${offerWhere}. Як потрапити на карту?`,
      a: joinAnswer,
    },
  ];
  return { intro, faq };
}

/** «Novix (вулиця Пономарьова, 2, +380…)» for FAQ answers. Real card data only. */
function faqCardMention(loc, extra) {
  const name = tidyCardTitle(loc?.title) || String(loc?.title || '').trim();
  if (!name) return '';
  const bits = [];
  const address = String(loc?.address || '')
    .split(',')
    .slice(0, 2)
    .map((part) => part.trim())
    .filter(Boolean)
    .join(', ');
  if (address) bits.push(address);
  if (hasPublicPhone(loc)) bits.push(String(loc.phone).trim());
  if (extra) bits.push(extra);
  return bits.length ? `${name} (${bits.join(', ')})` : name;
}

function faqJoinList(items) {
  if (items.length <= 1) return items[0] || '';
  return `${items.slice(0, -1).join('; ')} та ${items[items.length - 1]}`;
}

/**
 * Conversational questions people ask an AI search: «Сантехнік у Коцюбинському: до кого звернутися?»,
 * «Де у Коцюбинському замовити ремонт дрібної побутової техніки?». Answers name real cards only;
 * no rows when the page has no cards.
 */
function naturalFaqRows({ name, where, list, topicKey = '' } = {}) {
  const cards = (Array.isArray(list) ? list : []).filter((loc) => loc && loc.title && !locationIsDiscreet(loc));
  if (!cards.length || !name) return [];
  const rows = [];
  const claimedFirst = cards
    .slice()
    .sort((a, b) => Number(Boolean(b.providerId)) - Number(Boolean(a.providerId)));
  const top = claimedFirst.slice(0, 3).map((loc) => faqCardMention(loc)).filter(Boolean);
  if (top.length) {
    const more = cards.length > top.length ? ` Усього на Mapfix ${cards.length} ${placesWord(cards.length)}, повний список нижче.` : '';
    rows.push({
      q: `${name} ${where}: до кого звернутися?`,
      a: `Наприклад: ${faqJoinList(top)}.${more} Телефонуйте напряму, Mapfix не бере комісії.`,
    });
  }
  // Services named on the cards themselves (price lists), most common first.
  // Same topic filter as the visible price block, so a phones page never asks about Windows installs.
  // Only pages with a keyword topic (repair services): a plumber page must not ask about «майстер на годину».
  const topic = topicKey ? PRICE_TOPICS[topicKey] || null : null;
  if (!topic) return rows;
  const byService = new Map();
  for (const loc of cards) {
    const prices = loc.prices && typeof loc.prices === 'object' && !Array.isArray(loc.prices) ? loc.prices : {};
    for (const [rawName, rawPrice] of Object.entries(prices)) {
      const service = String(rawName || '').replace(/\s+/g, ' ').trim();
      if (service.length < 4 || service.length > 70 || isDiscreetServiceName(service)) continue;
      if (!topic.test(service)) continue;
      const key = service.toLowerCase();
      if (key === String(name).toLowerCase()) continue;
      if (!byService.has(key)) byService.set(key, { service, cards: [] });
      const entry = byService.get(key);
      if (!entry.cards.some((row) => row.loc.id === loc.id)) entry.cards.push({ loc, price: priceValueUah(rawPrice) });
    }
  }
  const services = [...byService.values()]
    .sort((a, b) => b.cards.length - a.cards.length || a.service.localeCompare(b.service, 'uk'))
    .slice(0, 2);
  for (const entry of services) {
    const mentions = entry.cards
      .slice(0, 3)
      .map(({ loc, price }) => faqCardMention(loc, price ? `від ${formatUah(price)}` : ''))
      .filter(Boolean);
    if (!mentions.length) continue;
    rows.push({
      q: `${entry.service} ${where}: де зробити?`,
      a: `Послугу «${entry.service}» на Mapfix вказали: ${faqJoinList(mentions)}. Перед візитом уточніть деталі телефоном.`,
    });
  }
  return rows;
}

const DEFAULT_SEO = {
  h1: 'Майстри та ремонт у Києві',
  title: 'Mapfix — майстер додому, сантехнік Київ, ремонт поруч',
  description:
    'Карта майстрів у Києві: сантехнік, ремонт квартири, майстер додому. Знайдіть виконавця поруч — безкоштовно, без комісії, напряму до майстра.',
  keywords:
    'майстер додому, сантехнік Київ, ремонт, майстер Київ, карта послуг, сантехнік, електрик, ремонт квартири, Mapfix',
};

/** Place phrase with its preposition: «у Коцюбинському», «на Святошині», «у Києві». */
function areaAt(areaKey) {
  const hit = SEO_AREAS[areaKey];
  if (!hit) return 'у Києві';
  return hit.at || `на ${hit.on || hit.name}`;
}

function placeBit(areaKey) {
  return ` ${areaAt(areaKey)}`;
}

function resolveAreaKey(raw) {
  const hit = SEO_AREAS[String(raw || '').toLowerCase().trim()];
  return hit ? hit.key : '';
}

function resolvePathAlias(raw) {
  return PATH_ALIASES[String(raw || '').toLowerCase().trim()] || null;
}

function areaName(key) {
  const hit = SEO_AREAS[key];
  return hit ? hit.name : '';
}

function catalogKeysFrom(catalog) {
  const keys = new Set(KNOWN_CATS);
  Object.keys(catalog || {}).forEach((k) => keys.add(k));
  return keys;
}

function parseLanding({ pathname, query, catalog } = {}) {
  const q = query || {};
  const cats = catalogKeysFrom(catalog);
  const parts = String(pathname || '/')
    .split('/')
    .filter(Boolean)
    .map((p) => {
      try {
        return decodeURIComponent(p);
      } catch {
        return p;
      }
    });

  let loc = String(q.loc || '').trim();
  let cat = String(q.cat || '').trim();
  let area = resolveAreaKey(q.area);
  let sub = String(q.sub || '').trim();

  if (parts[0] === 'p' && parts[1]) loc = parts[1];
  if (parts[0] === 'kyiv' || parts[0] === 'kiev') {
    const a = (parts[1] || '').toLowerCase();
    const b = (parts[2] || '').toLowerCase();
    const c = (parts[3] || '').toLowerCase();
    const areaA = resolveAreaKey(a);
    const aliasA = resolvePathAlias(a);
    const aliasB = resolvePathAlias(b);
    if (areaA) {
      area = areaA;
      if (b && cats.has(b)) {
        cat = b;
        if (c) sub = c;
      } else if (aliasB) {
        cat = aliasB.cat;
        sub = aliasB.sub || sub;
      }
    } else if (aliasA) {
      cat = aliasA.cat;
      sub = aliasA.sub || sub;
    } else if (a && cats.has(a)) {
      cat = a;
      if (b) sub = b;
    }
  }

  if (cat && !cats.has(cat)) cat = '';
  return { loc, cat, area, sub };
}

function canonicalPath({ loc, cat, area, sub } = {}) {
  if (loc) return `/p/${encodeURIComponent(loc)}`;
  const canonSub = sub ? canonicalSubKey(cat, sub) : '';
  if (area && cat && canonSub) {
    return `/kyiv/${encodeURIComponent(area)}/${encodeURIComponent(cat)}/${encodeURIComponent(canonSub)}`;
  }
  if (area && cat) return `/kyiv/${encodeURIComponent(area)}/${encodeURIComponent(cat)}`;
  if (area) return `/kyiv/${encodeURIComponent(area)}`;
  if (cat && canonSub) return `/kyiv/${encodeURIComponent(cat)}/${encodeURIComponent(canonSub)}`;
  if (cat) return `/kyiv/${encodeURIComponent(cat)}`;
  return '/';
}

function normalizePath(pathname) {
  const path = String(pathname || '/') || '/';
  if (path.length > 1 && path.endsWith('/')) return path.slice(0, -1);
  return path;
}

function canonicalUrl(landing, extraQuery) {
  const path = canonicalPath(landing);
  const params = new URLSearchParams();
  if (extraQuery) {
    new URLSearchParams(String(extraQuery).replace(/^\?/, '')).forEach((value, key) => {
      if (value) params.set(key, value);
    });
  }
  const page = Number(landing?.page) || 1;
  if (page > 1) params.set('page', String(page));
  const qs = params.toString();
  return siteBaseUrl() + path + (qs ? `?${qs}` : '');
}

function listingPath(landing) {
  const path = canonicalPath(landing);
  const page = Number(landing?.page) || 1;
  return page > 1 ? `${path}?page=${page}` : path;
}

function keepTrackingQuery(query) {
  const q = query || {};
  const next = new URLSearchParams();
  for (const k of [
    'claim',
    'add',
    'feedback',
    'q',
    'utm_source',
    'utm_medium',
    'utm_campaign',
    'utm_content',
    'utm_term',
    'fbclid',
    'gclid',
    'ttclid',
    'yclid',
  ]) {
    if (q[k]) next.set(k, String(q[k]));
  }
  const page = String(q.page || '');
  if (/^[1-9]\d*$/.test(page) && page !== '1') next.set('page', page);
  return next.toString();
}

function shouldRedirectLegacy(pathname, query) {
  const path = String(pathname || '/') || '/';
  if (path !== '/' && path !== '/index.html' && path !== '/kyiv' && path !== '/kiev') return false;
  const q = query || {};
  return Boolean(q.loc || q.cat || q.area || q.sub);
}

function shouldRedirectAlias(pathname, landing) {
  const path = normalizePath(pathname);
  if (path === '/' || path === '/index.html') return false;
  if (path === '/kyiv' || path === '/kiev') return false;
  const canon = canonicalPath(landing);
  if (path.startsWith('/kiev')) return Boolean(landing.loc || landing.cat || landing.area || landing.sub);
  return path !== canon && Boolean(landing.loc || landing.cat || landing.area || landing.sub);
}

const METRO_AREA_ALIASES = {
  'metro-akademmistechko': 'akademmistechko',
  'metro-sviatoshyn': 'sviatoshyn',
  'metro-svyatoshyn': 'sviatoshyn',
};

/** Metro URLs are aliases only. They 301 to the existing district hub and never become their own catalog. */
function metroPathRedirect(pathname) {
  const parts = splitPath(pathname);
  if (parts[0] !== 'kyiv' && parts[0] !== 'kiev') return '';
  const area = METRO_AREA_ALIASES[String(parts[1] || '').toLowerCase()];
  if (!area) return '';
  const rest = parts.slice(2);
  if (rest.length > 2) return '';
  if (rest.some((part) => !/^[a-z0-9_]+$/i.test(part))) return '';
  return canonicalPath({ area, cat: rest[0] || '', sub: rest[1] || '' });
}

function seoForHome(areaKey) {
  const place = areaName(areaKey);
  const p = placeBit(areaKey);
  const url = canonicalUrl({ area: areaKey || '' });
  if (place) {
    return {
      h1: `Майстри${p}`,
      title: `Майстри${p} — карта послуг Mapfix`,
      description: `Карта майстрів${p}: сантехнік, ремонт, автосервіс. Телефонуйте напряму, без комісій посередника.`,
      keywords: `майстер ${place}, сантехнік ${place}, ремонт ${place}, Mapfix`,
      url,
      image: siteBaseUrl() + '/icon-512.png',
    };
  }
  return { ...DEFAULT_SEO, url, image: siteBaseUrl() + '/icon-512.png' };
}

function seoForCategory(catKey, catName, areaKey, subKey, subName) {
  const place = areaName(areaKey);
  const p = placeBit(areaKey);
  const canonSub = subKey ? canonicalSubKey(catKey, subKey) : '';
  const subCopy = canonSub ? SUB_COPY[`${catKey}/${canonSub}`] : null;
  const name = stripHeadingDecor(subName || catName) || canonSub || catKey || 'Послуги';
  const url = canonicalUrl({ cat: catKey, area: areaKey || '', sub: canonSub || '' });
  // A subcategory must keep its own query. Falling back to the category copy made
  // /legal, /legal/notary and /legal/lawyer share one title and one H1.
  if (canonSub) {
    if (subCopy) {
      return {
        h1: subCopy.h1(p),
        title: subCopy.title(p),
        description: subCopy.description(p),
        keywords: `${subCopy.keywords}, ${place || 'Київ'}`,
        url,
        image: siteBaseUrl() + '/icon-512.png',
      };
    }
    return {
      h1: `${name}${p}`,
      title: `${name}${p} — адреси й телефони | Mapfix`,
      description: `${name}${p}: адреси, телефони й графік на карті Mapfix. Телефонуйте напряму, без комісії.`,
      keywords: `${name}, ${place || 'Київ'}, Mapfix`,
      url,
      image: siteBaseUrl() + '/icon-512.png',
    };
  }
  const copy = CAT_COPY[catKey];
  if (copy) {
    return {
      h1: copy.h1(p),
      title: copy.title(p),
      description: copy.description(p),
      keywords: `${copy.keywords}, ${place || 'Київ'}`,
      url,
      image: siteBaseUrl() + '/icon-512.png',
    };
  }
  return {
    h1: `${name}${p}`,
    title: `${name}${p} — майстри поруч | Mapfix`,
    description: `${name}${p}. Майстер додому, ремонт — оберіть виконавця на карті Mapfix.`,
    keywords: `${name}, ${place || 'Київ'}, майстер додому, сантехнік Київ, ремонт, Mapfix`,
    url,
    image: siteBaseUrl() + '/icon-512.png',
  };
}

/** Nominative business type for a subcategory. Unknown keys fall back to the catalog name. */
const KIND_BY_SUB = {
  dentistry: 'Стоматологічна клініка',
  therapy: 'Медичний кабінет',
  diagnostics: 'Діагностичний центр',
  physiotherapy: 'Кабінет фізіотерапії',
  psychology: 'Психолог',
  medical_massage: 'Кабінет лікувального масажу',
  aesthetic_medicine: 'Клініка естетичної медицини',
  ophthalmology: 'Офтальмологія',
  ent: 'ЛОР-кабінет',
  pediatrics: 'Педіатр',
  dermatology: 'Дерматолог',
  wellness: 'Велнес і SPA',
  nails: 'Майстерня манікюру',
  barber: 'Барбершоп',
  hair: 'Перукарня',
  brows: 'Майстер брів і вій',
  massage: 'Масажний кабінет',
  cosmetology: 'Кабінет косметолога',
  makeup: 'Майстер макіяжу',
  depilation: 'Кабінет депіляції',
  permanent_makeup: 'Майстер перманентного макіяжу',
  tyres: 'Шиномонтаж',
  wash: 'Автомийка',
  maintenance: 'СТО',
  auto_repair: 'Автосервіс',
  auto_electric: 'Автоелектрик',
  auto_ac: 'Сервіс автокондиціонерів',
  auto_glass: 'Автоскло',
  body_paint: 'Кузовний сервіс',
  tow: 'Евакуатор',
  shoes: 'Майстерня ремонту взуття',
  atelier: 'Ательє',
  keys: 'Виготовлення ключів',
  phones: 'Ремонт телефонів',
  computers: 'Ремонт компʼютерів',
  appliances: 'Ремонт побутової техніки',
  watches_jewelry: 'Ремонт годинників',
  grooming: 'Грумінг',
  vet: 'Ветеринарна клініка',
  pet_hotel: 'Готель для тварин',
  training: 'Дресирування',
  electrician: 'Електрик',
  plumber: 'Сантехнік',
  handyman: 'Майстер на годину',
  gas_appliances: 'Майстер із газового обладнання',
  cleaning: 'Клінінг',
  ac_climate: 'Майстер з кондиціонерів',
  renovation: 'Ремонт квартир',
  locksmith: 'Майстер із замків',
  languages: 'Мовні курси',
  kids_clubs: 'Дитячий клуб',
  creative: 'Творча студія',
  tutoring: 'Репетитор',
  it_courses: 'IT-курси',
  driving: 'Автошкола',
  dance: 'Студія танців',
  rent: 'Оренда майданчика',
  fitness: 'Фітнес-зал',
  sections: 'Спортивна секція',
  martial: 'Єдиноборства',
  swimming: 'Басейн',
  outdoor: 'Активний відпочинок',
  housing: 'Оренда житла',
  tools: 'Оренда інструменту',
  equipment: 'Оренда обладнання',
  vehicles: 'Оренда авто',
  spaces: 'Оренда приміщення',
  events: 'Оренда для свят',
  photo_video: 'Оренда фото і відео',
  construction: 'Оренда будівельної техніки',
  cakes: 'Торти на замовлення',
  bakery: 'Випічка на замовлення',
  catering: 'Кейтеринг',
  custom_furniture: 'Меблі на замовлення',
  assembly: 'Збирання меблів',
  kitchen: 'Кухні на замовлення',
  wardrobes: 'Шафи на замовлення',
  upholstery: 'Перетяжка меблів',
  restoration: 'Реставрація меблів',
  installation: 'Монтаж меблів',
  office: 'Офісні меблі',
  mattress_soft: 'Мʼякі меблі',
  delivery: 'Доставка меблів',
};

const CARD_DAY_ORDER = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const CARD_DAY_SHORT = {
  Monday: 'пн',
  Tuesday: 'вт',
  Wednesday: 'ср',
  Thursday: 'чт',
  Friday: 'пт',
  Saturday: 'сб',
  Sunday: 'нд',
};

function normalizeCardText(text) {
  return String(text || '')
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** «Імпортовано з OpenStreetMap. © OpenStreetMap contributors: https://www.openstreetmap.org/node/1» (places-publish.js). */
const OSM_CREDIT_STUB_RE =
  /^імпортовано з openstreetmap\.\s*©\s*openstreetmap contributors(?::\s*https:\/\/www\.openstreetmap\.org\/(?:node|way|relation)\/\d+)?[.!?]?$/i;
const OSM_CREDIT_URL_RE = /https:\/\/www\.openstreetmap\.org\/(?:node|way|relation)\/\d+/;

/** Empty text and machine import stubs. A sentence written by a master is not a stub. */
function isImportTemplateText(text) {
  const s = normalizeCardText(text);
  if (!s) return true;
  if (/^імпортовано з google maps(?:\s*\([^)]{0,80}\))?[.!?]?$/i.test(s)) return true;
  if (/^знайдено на google maps[.!?]?$/i.test(s)) return true;
  if (/^імпортовано з google places(?:\s*\([^)]{0,80}\))?[.!?]?$/i.test(s)) return true;
  if (/^імпортовано з openstreetmap(?:\s*\([^)]{0,80}\))?[.!?]?$/i.test(s)) return true;
  if (/^знайдено в openstreetmap(?:\s*\([^)]{0,80}\))?[.!?]?$/i.test(s)) return true;
  if (/^імпортовано з csv[.!?]?$/i.test(s)) return true;
  if (OSM_CREDIT_STUB_RE.test(s)) return true;
  if (/^тип:\s*[a-z0-9_]+(?:\s*,\s*[a-z0-9_]+){0,12}[.!?]?$/i.test(s)) return true;
  return false;
}

function stableIdHash(value) {
  const s = String(value || '');
  let h = 2166136261;
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function lowerFirstUk(value) {
  const s = String(value || '');
  if (!s) return s;
  const second = s.charAt(1);
  if (second && second !== second.toLocaleLowerCase('uk-UA') && second === second.toLocaleUpperCase('uk-UA')) {
    return s;
  }
  return s.charAt(0).toLocaleLowerCase('uk-UA') + s.slice(1);
}

function upperFirstUk(value) {
  const s = String(value || '');
  if (!s) return s;
  return s.charAt(0).toLocaleUpperCase('uk-UA') + s.slice(1);
}

function cleanKindLabel(label) {
  let s = stripHeadingDecor(String(label || ''));
  if (s.includes('/')) s = s.split('/').pop().trim();
  s = s
    .replace(/\s*\([^)]*\)\s*/g, ' ')
    .replace(/^послуги\s+/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  return s;
}

function businessKind(loc, catalog) {
  const subs = Array.isArray(loc?.subcats) ? loc.subcats : [];
  const first = String(subs[0] || '');
  if (first && KIND_BY_SUB[first]) return KIND_BY_SUB[first];
  if (first) {
    const cleaned = cleanKindLabel(subcatLabel(catalog, loc?.cat, first));
    if (cleaned && cleaned.toLocaleLowerCase('uk-UA') !== first.toLocaleLowerCase('uk-UA')) return cleaned;
  }
  const cat = cleanKindLabel(categoryLabelOf(catalog, loc?.cat));
  if (cat && cat.toLocaleLowerCase('uk-UA') !== String(loc?.cat || '').toLocaleLowerCase('uk-UA')) return cat;
  return 'Майстер';
}

function cardDisplayName(loc) {
  const name = stripHeadingDecor(String(loc?.title || '').replace(/\s+/g, ' ').trim())
    .replace(/^[«"“]+|[»"”]+$/g, '')
    .replace(/[.!?…]+$/g, '')
    .trim();
  return name || 'Майстер';
}

function loosenStreetPart(part) {
  return String(part || '').replace(/^(вул|ул|просп|пр-т|бул|б-р|пров|пл|наб)\.(?=\S)/i, '$1. ');
}

function streetAbbrev(kind) {
  const key = String(kind || '').toLocaleLowerCase('uk-UA').replace(/\.$/, '');
  if (key === 'вулиця' || key === 'вул' || key === 'улица' || key === 'ул' || key === 'street') return 'вул.';
  if (key === 'проспект' || key === 'просп' || key === 'пр-т') return 'просп.';
  if (key === 'бульвар' || key === 'бул' || key === 'б-р') return 'бульв.';
  if (key === 'провулок' || key === 'пров') return 'пров.';
  if (key === 'площа' || key === 'пл') return 'пл.';
  if (key === 'шосе') return 'шосе';
  if (key === 'набережна' || key === 'наб') return 'наб.';
  return '';
}

function houseNumberPart(part) {
  const s = String(part || '').trim();
  if (!s || /київ|киев|kyiv|коцюб|область|україна/i.test(s)) return '';
  if (/^\d{5}$/.test(s)) return '';
  if (/^\d+[0-9a-zа-яіїєґ\-\/]*$/i.test(s)) return s;
  if (/^\d+[a-zа-яіїєґ]?(?:\s*к\s*\d+)?$/i.test(s)) return s;
  return '';
}

function parseStreetPart(part) {
  const compact = loosenStreetPart(part).replace(/\s+/g, ' ').trim();
  if (!compact) return '';
  let match = compact.match(
    /^(вулиця|вул\.?|улица|ул\.?|проспект|просп\.?|пр-т|бульвар|бул\.?|б-р|провулок|пров\.?|площа|пл\.?|шосе|набережна|наб\.?)\s+(.+)$/i
  );
  if (match) {
    const abbr = streetAbbrev(match[1]);
    const name = match[2].trim();
    if (abbr && name && !/^\d{5}$/.test(name)) return `${abbr} ${name}`;
  }
  match = compact.match(/^(.+?)\s+(вулиця|проспект|бульвар|провулок|площа|шосе|набережна|street)$/i);
  if (match) {
    const abbr = streetAbbrev(match[2]);
    const name = match[1].trim();
    if (abbr && name) return `${abbr} ${name}`;
  }
  return '';
}

function streetFromAddress(address) {
  const parts = String(address || '')
    .split(',')
    .map((part) => part.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  for (let i = 0; i < parts.length; i += 1) {
    const street = parseStreetPart(parts[i]);
    if (!street) continue;
    const house = houseNumberPart(parts[i + 1]);
    return house ? `${street}, ${house}` : street;
  }
  return '';
}

function localityLabel(loc) {
  const key = primaryDistrict(loc);
  if (key && key !== 'kyiv' && SEO_AREAS[key]) return SEO_AREAS[key].name;
  const address = String(loc?.address || '');
  if (/коцюбин/i.test(address)) return 'Коцюбинське';
  if (key === 'kyiv' || /київ|киев|\bkyiv\b/i.test(address)) return 'Київ';
  return '';
}

function shortAddressFallback(address, locality) {
  const parts = String(address || '')
    .split(',')
    .map((part) => part.replace(/\s+/g, ' ').trim())
    .filter((part) => part && !/^\d{5}$/.test(part) && !/^(україна|київська область)$/i.test(part));
  const meaningful = parts.filter((part) => !/^(м\.?\s*)?(київ|киев|kyiv|коцюбинське|коцюбинское)$/i.test(part));
  if (!meaningful.length) return '';
  let text = meaningful.slice(0, 2).join(', ');
  if (text.length > 72) text = text.slice(0, 71).replace(/\s+\S*$/, '').trim();
  if (locality && !text.toLocaleLowerCase('uk-UA').includes(locality.toLocaleLowerCase('uk-UA'))) {
    text = `${text}, ${locality}`;
  }
  return text;
}

function placeClause(loc) {
  const street = streetFromAddress(loc?.address);
  const locality = localityLabel(loc);
  if (street && locality && !street.toLocaleLowerCase('uk-UA').includes(locality.toLocaleLowerCase('uk-UA'))) {
    return `на ${street}, ${locality}`;
  }
  if (street) return `на ${street}`;
  const raw = shortAddressFallback(loc?.address, locality);
  if (raw) return `за адресою ${raw}`;
  if (locality === 'Коцюбинське') return 'у Коцюбинському';
  if (locality === 'Київ') return 'у Києві';
  if (locality) {
    const on = SEO_AREAS[primaryDistrict(loc)]?.on;
    if (on) return `на ${on}`;
  }
  return '';
}

function formatHourMinute(value) {
  const match = String(value || '').match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return '';
  return `${Number(match[1])}:${match[2]}`;
}

function hoursSummary(loc) {
  const byDay = new Map();
  for (const spec of openingHoursSpecification(loc)) {
    const opens = formatHourMinute(spec.opens);
    const closes = formatHourMinute(spec.closes);
    if (!opens || !closes || !CARD_DAY_SHORT[spec.dayOfWeek]) continue;
    const label = `${opens}–${closes}`;
    const prev = byDay.get(spec.dayOfWeek) || [];
    if (!prev.includes(label)) prev.push(label);
    byDay.set(spec.dayOfWeek, prev);
  }
  if (!byDay.size) {
    const raw = `${loc?.workingHours || ''} ${Object.values(loc?.schedule || {}).join(' ')}`;
    if (/цілодобово|24\s*години|24\s*\/\s*7/i.test(raw)) return 'цілодобово';
    return '';
  }
  const groups = [];
  for (const day of CARD_DAY_ORDER) {
    if (!byDay.has(day)) continue;
    const hours = byDay.get(day).join(', ');
    const last = groups[groups.length - 1];
    const prevIndex = last ? CARD_DAY_ORDER.indexOf(last.end) : -2;
    if (last && last.hours === hours && CARD_DAY_ORDER.indexOf(day) === prevIndex + 1) last.end = day;
    else groups.push({ start: day, end: day, hours });
  }
  return groups
    .slice(0, 3)
    .map((group) =>
      group.start === group.end
        ? `${CARD_DAY_SHORT[group.start]} ${group.hours}`
        : `${CARD_DAY_SHORT[group.start]}–${CARD_DAY_SHORT[group.end]} ${group.hours}`
    )
    .join(', ');
}

function hasPublicPhone(loc) {
  return String(loc?.phone || '').replace(/\D/g, '').length >= 9;
}

function extraServiceNames(loc, catalog, kind) {
  const subs = Array.isArray(loc?.subcats) ? loc.subcats : [];
  const names = [];
  const seen = new Set([String(kind || '').toLocaleLowerCase('uk-UA')]);
  function add(raw) {
    const name = cleanKindLabel(raw);
    if (!name) return;
    const key = name.toLocaleLowerCase('uk-UA');
    if (seen.has(key)) return;
    seen.add(key);
    names.push(name);
  }
  for (const sub of subs.slice(1)) add(subcatLabel(catalog, loc?.cat, sub));
  const prices = loc?.prices && typeof loc.prices === 'object' && !Array.isArray(loc.prices) ? Object.keys(loc.prices) : [];
  for (const name of prices) {
    if (names.length >= 3) break;
    add(name);
  }
  return names.slice(0, 3);
}

/**
 * Ukrainian card paragraph from fields already shown on the card.
 * Wording is one of four templates chosen by a stable hash of the id.
 * No reviews, ratings, or prices are invented.
 */
function generatedCardParagraph(loc, catalog) {
  const kind = upperFirstUk(businessKind(loc, catalog));
  const name = cardDisplayName(loc);
  const place = placeClause(loc);
  const hours = hoursSummary(loc);
  const phone = hasPublicPhone(loc);
  const services = extraServiceNames(loc, catalog, kind);
  const n = stableIdHash(loc?.id) % 4;
  const where = place ? ` ${place}` : '';
  const hoursWork = hours ? `Працює ${hours}.` : '';
  const hoursGraph = hours ? `Графік: ${hours}.` : '';
  const servicesBit = services.length ? `Послуги: ${services.join(', ')}.` : '';
  const phoneLines = phone
    ? [
        'Телефонуйте напряму, без посередників і комісій.',
        'Дзвоніть напряму, без комісії і посередників.',
        'Телефон є на картці — звʼяжіться напряму, без комісії.',
        'Зателефонуйте напряму, без посередників і комісій.',
      ]
    : [
        'Без посередників і комісій.',
        'Без комісії посередника.',
        'Mapfix не бере комісії.',
        'Домовляйтесь напряму, без комісії.',
      ];
  const tail = phoneLines[n];
  let text = '';
  if (n === 1) text = `«${name}» — ${lowerFirstUk(kind)}${where}. ${hoursWork} ${tail}`;
  else if (n === 2) text = `${kind} «${name}»${where}. ${servicesBit} ${hoursWork} ${tail}`;
  else if (n === 3) text = `${kind} «${name}»${where}. ${hoursGraph} ${tail}`;
  else text = `${kind} «${name}»${where}. ${hoursWork} ${tail}`;
  return text.replace(/\s+/g, ' ').replace(/\s+\./g, '.').trim();
}

/**
 * Description shown on the public card and in meta.
 * Master-written text is kept. Empty values and import stubs are replaced here, not in the database.
 */
function publicCardText(loc, catalog) {
  const collapsed = normalizeCardText(loc?.text);
  if (!isImportTemplateText(collapsed)) return collapsed;
  return generatedCardParagraph(loc, catalog);
}

/**
 * Card text for the visible card: same as publicCardText, but an imported OSM card keeps its
 * ODbL credit with the link to the source object after the generated sentence.
 */
function publicCardTextWithCredit(loc, catalog) {
  const base = publicCardText(loc, catalog);
  const collapsed = normalizeCardText(loc?.text);
  const url = OSM_CREDIT_STUB_RE.test(collapsed) ? (collapsed.match(OSM_CREDIT_URL_RE) || [''])[0] : '';
  return url ? `${base} © OpenStreetMap contributors: ${url}` : base;
}

/** Collapse spaces, including a space before a comma in imported names. */
function tidyCardTitle(title) {
  return String(title || '')
    .replace(/\s+,/g, ',')
    .replace(/\s+\./g, '.')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Latin-heavy or messy punctuation: better to write a Ukrainian snippet than to show the raw name. */
function hasAwkwardCardTitle(title) {
  const raw = String(title || '');
  const s = tidyCardTitle(raw);
  if (!s) return false;
  if (/\s+,/.test(raw) || /\s+\./.test(raw)) return true;
  const letters = s.match(/\p{L}/gu) || [];
  if (!letters.length) return false;
  const cyrillic = letters.filter((ch) => /\p{Script=Cyrillic}/u.test(ch)).length;
  return cyrillic / letters.length < 0.35;
}

function hasRealCardPhone(loc) {
  return String(loc?.phone || '').replace(/\D/g, '').length >= 10;
}

function hasRealCardHours(loc) {
  if (openingHoursSpecification(loc).length) return true;
  return /цілодобово|24\s*години|24\s*\/\s*7/i.test(String(loc?.workingHours || ''));
}

function hasRealCardReviews(loc) {
  return mapfixReviews(loc).length > 0;
}

/** «Послуга на вул. X, N — телефон, години | Mapfix». Facts appear only when the card has them. */
function ukrainianCardTitle(loc, catalog) {
  const service = cardServiceLabel(loc, catalog);
  const street = streetFromAddress(loc?.address);
  const locality = localityLabel(loc);
  let place = '';
  if (street) place = `на ${street}`;
  else if (locality === 'Коцюбинське') place = 'у Коцюбинському';
  else if (locality) place = `у ${locality}`;
  const bits = [];
  if (hasRealCardReviews(loc)) bits.push('відгуки');
  if (hasRealCardPhone(loc)) bits.push('телефон');
  if (hasRealCardHours(loc)) bits.push('години');
  const facts = bits.length ? ` — ${bits.join(', ')}` : '';
  const head = place ? `${service} ${place}` : service;
  return `${head}${facts} | Mapfix`.replace(/\s+,/g, ',').replace(/\s+/g, ' ').trim();
}

function ukrainianCardDescription(loc, catalog) {
  const service = cardServiceLabel(loc, catalog);
  const where = placeClause(loc);
  const parts = [`${service}${where ? ` ${where}` : ''}.`];
  const hours = hoursSummary(loc);
  if (hours) parts.push(hours === 'цілодобово' ? 'Працює цілодобово.' : `Працює ${hours}.`);
  if (hasRealCardPhone(loc)) parts.push('Телефон є на картці, телефонуйте напряму, без комісії.');
  else parts.push('Дивіться контакти на картці Mapfix і домовляйтесь напряму, без комісії.');
  return clipMeta(parts.join(' ').replace(/\s+/g, ' ').replace(/\s+\./g, '.').trim(), 160);
}

/** «Назва: тип, населений пункт | Mapfix». The name is clipped, the type and place never are. */
function cardTitle(loc, name, catalog) {
  if (hasAwkwardCardTitle(name) || hasAwkwardCardTitle(loc?.title)) {
    return ukrainianCardTitle(loc, catalog);
  }
  const kind = lowerFirstUk(businessKind(loc, catalog));
  const place = localityLabel(loc);
  const suffix = `: ${[kind, place].filter(Boolean).join(', ')} | Mapfix`;
  const room = Math.max(24, 64 - suffix.length);
  return `${clipMeta(tidyCardTitle(name), room)}${suffix}`;
}

function seoForLocation(loc, catName, catalog) {
  const rawTitle = tidyCardTitle(stripHeadingDecor(String(loc?.title || 'Майстер').trim())) || 'Майстер';
  const cat = stripHeadingDecor(catName) || 'майстер';
  const url = canonicalUrl({ loc: loc?.id || '' });
  const awkward = hasAwkwardCardTitle(rawTitle) || hasAwkwardCardTitle(loc?.title);
  return {
    h1: rawTitle,
    title: awkward ? ukrainianCardTitle(loc, catalog) : cardTitle(loc, rawTitle, catalog),
    description: awkward
      ? ukrainianCardDescription(loc, catalog)
      : clipMeta(publicCardText(loc, catalog), 160),
    keywords: `${clipMeta(rawTitle, 40)}, ${cat}, майстер додому, Київ, Mapfix`,
    url,
    image: businessPhotoUrl(loc) || siteBaseUrl() + '/icon-512.png',
  };
}


/**
 * Prices that masters themselves published on their public cards. Used only to show a "from" price and a short
 * price list on repair pages; nothing is computed or invented, a card without prices contributes nothing.
 */
const PRICE_TOPICS = {
  'repair/phones': /телефон|смартфон|дисплей|екран|акумулятор|розʼєм|роз'єм|розъем|прошивк|гаджет|вологи/i,
  'repair/computers': /(?:^|[\s/])пк(?:[\s/]|$)|ноутбук|windows|hdd|ssd|термопаст|вірус|пам[ʼ']ят/i,
  'repair/appliances': /побутов|техніки|пральн|посудомий|холодильник|бойлер|кондиціонер|плит|машин/i,
};
PRICE_TOPICS.repair = new RegExp(
  Object.entries(PRICE_TOPICS)
    .filter(([key]) => key.startsWith('repair/'))
    .map(([, re]) => re.source)
    .join('|'),
  'i'
);
Object.assign(PRICE_TOPICS, {
  'beauty/nails': /манікюр|педикюр|нігт/i,
  'beauty/barber': /стрижк|борід|бород|гоління|камуфляж/i,
  'beauty/hair': /стрижк|фарбуван|волосс|зачіск|укладк|кератин|кос/i,
  'beauty/brows': /бров|вій/i,
  'beauty/massage': /масаж/i,
});

function priceValueUah(raw) {
  const match = String(raw ?? '').replace(/\u00a0/g, ' ').match(/\d[\d ]*/);
  if (!match) return null;
  const value = Number(match[0].replace(/ /g, ''));
  return Number.isFinite(value) ? value : null;
}

/** Pages that may show card prices. A subcategory page uses every price of its cards unless a keyword filter exists. */
function priceTopicKey(landing) {
  if (!landing || landing.loc || !landing.cat) return '';
  if (landing.sub) return `${landing.cat}/${landing.sub}`;
  return PRICE_TOPICS[landing.cat] ? landing.cat : '';
}

/** Cards on this page with published prices for its topic: the fullest price lists first, at most three. */
function pagePriceHighlights(landing, listing) {
  const key = priceTopicKey(landing);
  if (!key || (Number(landing.page) || 1) !== 1 || !listing || !listing.filtered.length) return null;
  const topic = PRICE_TOPICS[key] || null;
  const cards = [];
  let from = null;
  for (const loc of listing.filtered) {
    const source = loc && loc.prices && typeof loc.prices === 'object' && !Array.isArray(loc.prices) ? loc.prices : null;
    if (!source) continue;
    const rows = [];
    for (const [name, value] of Object.entries(source)) {
      const label = String(name || '').trim();
      const price = String(value ?? '').trim();
      if (!label || !price || (topic && !topic.test(label))) continue;
      const num = priceValueUah(price);
      rows.push({ name: label, price, value: num });
      if (num > 0 && (from === null || num < from)) from = num;
    }
    if (!rows.length || !loc.id) continue;
    cards.push({ id: loc.id, title: String(loc.title || 'Майстер').trim() || 'Майстер', rows });
  }
  if (!cards.length) return null;
  const numeric = (card) => card.rows.filter((row) => row.value !== null).length;
  cards.sort(
    (a, b) =>
      numeric(b) - numeric(a) || b.rows.length - a.rows.length || a.title.localeCompare(b.title, 'uk')
  );
  const byPrice = (a, b) => (a.value === null) - (b.value === null) || (a.value || 0) - (b.value || 0);
  return {
    from,
    cards: cards.slice(0, 3).map((card) => ({
      id: card.id,
      title: card.title,
      href: canonicalPath({ loc: card.id }),
      rows: [...card.rows]
        .sort(byPrice)
        .slice(0, 5)
        .map(({ name, price }) => ({ name, price })),
    })),
  };
}

function formatUah(value) {
  return `${Number(value).toLocaleString('uk-UA').replace(/\u00a0/g, ' ')} грн`;
}

/** Subpages whose price hint is safe to show in the snippet: the card prices are about that very service. */
const PRICE_SNIPPET_SUBS = new Set([
  'repair/phones',
  'repair/computers',
  'repair/appliances',
  'beauty/nails',
  'beauty/barber',
  'beauty/hair',
  'beauty/brows',
  'beauty/massage',
]);

/** Title and description of a district service page that carries real prices from cards. */
function withPriceHighlights(seo, landing, locs) {
  if (!landing.area || landing.loc || !landing.sub || (Number(landing.page) || 1) !== 1) return seo;
  const canonSub = canonicalSubKey(landing.cat, landing.sub);
  if (!PRICE_SNIPPET_SUBS.has(`${landing.cat}/${canonSub}`)) return seo;
  const listing = buildListing(landing, locs);
  const prices = pagePriceHighlights(landing, listing);
  if (!prices || !prices.from) return seo;
  const seenServices = new Set();
  const sample = prices.cards
    .flatMap((card) => card.rows)
    .filter((row) => priceValueUah(row.price) > 0)
    .sort((a, b) => priceValueUah(a.price) - priceValueUah(b.price))
    .filter((row) => {
      const key = row.name.split(/\s*\/\s*/)[0].trim().toLowerCase();
      if (!key || seenServices.has(key)) return false;
      seenServices.add(key);
      return true;
    })
    .slice(0, 2)
    .map((row) => `${lowerFirstUk(row.name.split(/\s*\/\s*/)[0])} ${row.price}`)
    .join(', ');
  const head = `${seo.h1}: ціни з карток від ${formatUah(prices.from)}`;
  const tail = 'Телефон і графік — на карті Mapfix.';
  const description = sample ? `${head} (${sample}). ${tail}` : `${head}. ${tail}`;
  return {
    ...seo,
    title: `${seo.h1} — від ${formatUah(prices.from)} | Mapfix`,
    description: clipMeta(description, 160),
  };
}


function withDistrictHubFacts(seo, landing, locs) {
  if (landing.loc || landing.cat || !landing.area || (Number(landing.page) || 1) !== 1) return seo;
  const areaKey = resolveAreaKey(landing.area);
  if (!areaKey) return seo;
  const listing = buildListing({ ...landing, area: areaKey, page: 1 }, locs);
  const n = listing.filtered.length;
  if (n < MIN_AREA_LISTING || listing.noindex) return seo;
  return {
    ...seo,
    title: `Майстри та послуги ${areaAt(areaKey)}: ${n} ${placesWord(n)} — адреси й телефони | Mapfix`,
    description: clipMeta(
      `Майстри та послуги ${areaAt(areaKey)}: ${n} ${placesWord(n)}. Адреси й телефони на картках. 0% комісії, прямі телефони майстрів без посередників.`,
      160
    ),
  };
}

/** District service pages: the real number of cards, in the snippet. Phones and computers keep their price snippet. */
function withListingFacts(seo, landing, locs) {
  if (landing.loc || !landing.sub || (Number(landing.page) || 1) !== 1) return seo;
  const canonSub = canonicalSubKey(landing.cat, landing.sub);
  const copy = SUB_COPY[`${landing.cat}/${canonSub}`];
  const listing = buildListing(landing, locs);
  if (listing.noindex) return seo;
  const n = listing.filtered.length;
  if (n < 1) return seo;
  if (landing.area && n < MIN_AREA_LISTING) return seo;
  const place = `${n} ${placesWord(n)}`;
  const task = copy && copy.task ? copy.task : 'адреси й телефони';
  return {
    ...seo,
    title: `${seo.h1}: ${place} — адреси й телефони | Mapfix`,
    description: clipMeta(
      `${seo.h1}: ${place} на карті Mapfix — ${task}. Контакти, адреси й графік на картках, без комісії.`,
      160
    ),
  };
}

function buildSeo(landing, data) {
  const catalog = data?.masterCatalog || {};
  let seo;
  if (landing.loc) {
    const loc = (data?.mockLocations || []).find((l) => l && l.id === landing.loc);
    if (loc) {
      seo = seoForLocation(loc, catalog[loc.cat]?.name || loc.cat, catalog);
    }
  }
  if (!seo && landing.cat && catalog[landing.cat]) {
    const canonSub = landing.sub ? canonicalSubKey(landing.cat, landing.sub) : '';
    const subName = canonSub
      ? catalog[landing.cat]?.subcats?.[canonSub]?.name || catalog[landing.cat]?.subcats?.[landing.sub]?.name
      : '';
    seo = seoForCategory(landing.cat, catalog[landing.cat].name, landing.area, canonSub, subName);
  }
  if (!seo) seo = seoForHome(landing.area);
  const seoLocs = Array.isArray(data?.mockLocations) ? data.mockLocations : [];
  seo = withDistrictHubFacts(seo, landing, seoLocs);
  seo = withListingFacts(seo, landing, seoLocs);
  seo = withPriceHighlights(seo, landing, seoLocs);
  const page = Number(landing.page) || 1;
  if (page > 1) {
    seo = {
      ...seo,
      title: `${seo.title} — сторінка ${page}`,
      url: canonicalUrl({ ...landing, page }),
    };
  }
  return seo;
}

function mapfixReviews(loc) {
  const reviews = Array.isArray(loc?.reviews) ? loc.reviews : [];
  return reviews.filter((review) => {
    if (!review || typeof review !== 'object') return false;
    const source = String(review.source || '').toLowerCase();
    if (source && source !== 'mapfix') return false;
    const collectedHere = source === 'mapfix' || Boolean(review.userId) || Boolean(review.createdAt);
    if (!collectedHere) return false;
    const rating = Number(review.rating);
    const text = String(review.text || '').trim();
    return text.length >= 3 && Number.isFinite(rating) && rating > 0 && rating <= 5;
  });
}

const WEEKDAY_TOKENS = [
  [/^(пн|пон)/i, 'Monday'],
  [/^(вт|вів)/i, 'Tuesday'],
  [/^(ср|сер)/i, 'Wednesday'],
  [/^(чт|чет)/i, 'Thursday'],
  [/^(пт|п['\u2019\u02bc]ят)/i, 'Friday'],
  [/^(сб|суб)/i, 'Saturday'],
  [/^(нд|нед)/i, 'Sunday'],
];

const SITE_ICON_RE = /\/(?:icon-512|icon-192|apple-touch-icon|favicon)\.(?:png|svg|ico)(?:$|\?)/i;

function weekdayName(label) {
  const value = String(label || '').trim().toLowerCase();
  for (const [re, day] of WEEKDAY_TOKENS) {
    if (re.test(value)) return day;
  }
  return '';
}

function hourRanges(text) {
  const raw = String(text || '').trim();
  if (!raw || /вихід|зачин|closed/i.test(raw)) return [];
  const ranges = [];
  const re = /(\d{1,2})[:.](\d{2})\s*[-–—]\s*(\d{1,2})[:.](\d{2})/g;
  let match = re.exec(raw);
  while (match) {
    ranges.push({
      opens: `${match[1].padStart(2, '0')}:${match[2]}`,
      closes: `${match[3].padStart(2, '0')}:${match[4]}`,
    });
    match = re.exec(raw);
  }
  return ranges;
}

function workingHourEntries(text) {
  return String(text || '')
    .split(/[;\n]+/)
    .map((part) => {
      const idx = part.indexOf(':');
      if (idx <= 0) return null;
      return [part.slice(0, idx).trim(), part.slice(idx + 1).trim()];
    })
    .filter(Boolean);
}

const WEEK_ORDER = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

/** «Пн-Пт» → Monday…Friday; «Сб» → Saturday. */
function weekdayNames(label) {
  const parts = String(label || '')
    .split(/\s*[-–—]\s*/)
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length === 2) {
    const from = WEEK_ORDER.indexOf(weekdayName(parts[0]));
    const to = WEEK_ORDER.indexOf(weekdayName(parts[1]));
    if (from >= 0 && to >= 0) {
      const days = [];
      for (let i = from; ; i = (i + 1) % 7) {
        days.push(WEEK_ORDER[i]);
        if (i === to || days.length >= 7) break;
      }
      return days;
    }
  }
  const day = weekdayName(label);
  return day ? [day] : [];
}

function specsFromRows(rows) {
  const specs = [];
  for (const [dayLabel, hours] of rows) {
    const days = weekdayNames(dayLabel);
    if (!days.length) continue;
    for (const range of hourRanges(hours)) {
      specs.push({
        '@type': 'OpeningHoursSpecification',
        dayOfWeek: days.length === 1 ? days[0] : days,
        opens: range.opens,
        closes: range.closes,
      });
    }
  }
  return specs;
}

/** schema.org subtype by catalog category (and a few subcategories). */
const SCHEMA_TYPE_BY_SUB = {
  'home/plumber': 'Plumber',
  'home/electrician': 'Electrician',
  'home/locksmith': 'Locksmith',
  'beauty/hair': 'HairSalon',
  'beauty/barber': 'HairSalon',
  'beauty/nails': 'NailSalon',
  'beauty/massage': 'HealthAndBeautyBusiness',
  'auto/tyres': 'AutoRepair',
  'auto/wash': 'AutoWash',
  'pets/vet': 'VeterinaryCare',
  'medical/dentistry': 'Dentist',
  'sport/fitness': 'ExerciseGym',
  'legal/notary': 'Notary',
  'legal/lawyer': 'Attorney',
  'legal/accountant': 'AccountingService',
  'legal/accounting': 'AccountingService',
};
const SCHEMA_TYPE_BY_CAT = {
  auto: 'AutoRepair',
  beauty: 'BeautySalon',
  home: 'HomeAndConstructionBusiness',
  furniture: 'HomeAndConstructionBusiness',
  medical: 'MedicalBusiness',
  legal: 'LegalService',
  food: 'FoodEstablishment',
  sport: 'SportsActivityLocation',
};

function schemaBusinessType(loc) {
  const subs = Array.isArray(loc?.subcats) ? loc.subcats : [];
  const matched = new Set();
  for (const rawSub of subs) {
    const canonSub = canonicalSubKey(loc?.cat, rawSub);
    const hit = SCHEMA_TYPE_BY_SUB[`${loc?.cat}/${canonSub}`] || SCHEMA_TYPE_BY_SUB[`${loc?.cat}/${rawSub}`];
    if (hit) matched.add(hit);
  }
  if (matched.size === 1) return [...matched][0];
  return SCHEMA_TYPE_BY_CAT[loc?.cat] || 'LocalBusiness';
}

/** Offers from the card's own price list. Prices only where a number is written. */
function businessOffers(loc) {
  const prices = loc?.prices && typeof loc.prices === 'object' && !Array.isArray(loc.prices) ? loc.prices : {};
  const offers = [];
  const values = [];
  for (const [rawName, rawPrice] of Object.entries(prices)) {
    const name = String(rawName || '').replace(/\s+/g, ' ').trim();
    if (!name || name.length > 120 || isDiscreetServiceName(name)) continue;
    const offer = { '@type': 'Offer', itemOffered: { '@type': 'Service', name } };
    const value = priceValueUah(rawPrice);
    if (value != null && value > 0) {
      values.push(value);
      if (/^\s*від(?:\s|\d|$)/i.test(String(rawPrice))) {
        offer.priceSpecification = { '@type': 'PriceSpecification', minPrice: value, priceCurrency: 'UAH' };
      } else {
        offer.price = value;
        offer.priceCurrency = 'UAH';
      }
    }
    offers.push(offer);
    if (offers.length >= 40) break;
  }
  let priceRange = '';
  if (values.length) {
    const min = Math.min(...values);
    const max = Math.max(...values);
    priceRange = min === max ? `${min} UAH` : `${min}–${max} UAH`;
  }
  return { offers, priceRange };
}

function openingHoursSpecification(loc) {
  const schedule = loc?.schedule;
  const scheduleRows =
    schedule && typeof schedule === 'object' && !Array.isArray(schedule) ? Object.entries(schedule) : [];
  const fromSchedule = specsFromRows(scheduleRows);
  if (fromSchedule.length) return fromSchedule;
  return specsFromRows(workingHourEntries(loc?.workingHours));
}

/** Real master photo only. The site icon is not a photo of the business. */
function businessPhotoUrl(loc) {
  const photos = Array.isArray(loc?.photos) ? loc.photos : [];
  for (const photo of photos) {
    const raw = String(photo?.url || '').trim();
    if (!raw || SITE_ICON_RE.test(raw)) continue;
    if (/^https?:\/\//i.test(raw)) return raw;
    if (raw.startsWith('/') && !raw.startsWith('//')) return siteBaseUrl() + raw;
  }
  return '';
}

function addressLocalityFor(loc) {
  return locationAreaKeys(loc).includes('kotsiubynske') ? 'Коцюбинське' : 'Київ';
}

function preferredAreaKeys(loc) {
  const keys = locationAreaKeys(loc);
  const ordered = [];
  if (keys.includes('kotsiubynske')) ordered.push('kotsiubynske');
  for (const key of keys) {
    if (!ordered.includes(key)) ordered.push(key);
  }
  return ordered;
}

function indexableDistrictCategory(loc, locations) {
  if (!loc?.cat) return '';
  for (const key of preferredAreaKeys(loc)) {
    if (isIndexableListing({ loc: '', cat: loc.cat, area: key, sub: '', page: 1 }, locations)) return key;
  }
  return '';
}

function jsonLdGraph(seo, landing, data) {
  const base = siteBaseUrl();
  const catalog = data?.masterCatalog || {};
  const graph = [
    {
      '@type': 'Organization',
      '@id': `${base}/#org`,
      name: 'Mapfix',
      url: base + '/',
      logo: `${base}/icon-512.png`,
      description: DEFAULT_SEO.description,
      areaServed: { '@type': 'City', name: 'Київ' },
    },
    {
      '@type': 'WebSite',
      '@id': `${base}/#website`,
      url: base + '/',
      name: 'Mapfix',
      inLanguage: 'uk-UA',
      publisher: { '@id': `${base}/#org` },
      potentialAction: {
        '@type': 'SearchAction',
        target: `${base}/?q={search_term_string}`,
        'query-input': 'required name=search_term_string',
      },
    },
  ];

  if (landing.loc) {
    const loc = (data?.mockLocations || []).find((l) => l && l.id === landing.loc);
    if (loc) {
      const node = {
        '@type': schemaBusinessType(loc),
        '@id': `${base}/p/${encodeURIComponent(loc.id)}#biz`,
        name: tidyCardTitle(loc.title) || loc.title,
        url: seo.url,
        address: postalAddressFor(loc, loc.address || undefined),
        areaServed: { '@type': 'City', name: addressLocalityFor(loc) },
      };
      if (loc.phone) node.telephone = loc.phone;
      const { offers, priceRange } = businessOffers(loc);
      if (priceRange) node.priceRange = priceRange;
      if (offers.length) node.makesOffer = offers;
      const about = clipMeta(publicCardText(loc, catalog), 300);
      if (about) node.description = about;
      const photo = businessPhotoUrl(loc);
      if (photo) node.image = photo;
      const hours = openingHoursSpecification(loc);
      if (hours.length) node.openingHoursSpecification = hours;
      const lat = Number(loc.lat);
      const lng = Number(loc.lng);
      if (Number.isFinite(lat) && Number.isFinite(lng)) {
        node.geo = { '@type': 'GeoCoordinates', latitude: lat, longitude: lng };
      }
      const ownedReviews = mapfixReviews(loc);
      if (ownedReviews.length) {
        const avg = ownedReviews.reduce((sum, review) => sum + Number(review.rating), 0) / ownedReviews.length;
        node.aggregateRating = {
          '@type': 'AggregateRating',
          ratingValue: Math.round(avg * 10) / 10,
          reviewCount: ownedReviews.length,
          bestRating: 5,
        };
      }
      graph.push(node);
      const districtKey = indexableDistrictCategory(loc, data?.mockLocations || []);
      const crumbName = districtKey
        ? `${shortCategoryLabel(catalog, loc.cat)} ${areaAt(districtKey)}`
        : stripHeadingDecor(catalog[loc.cat]?.name || loc.cat || 'Послуги');
      const crumbUrl = districtKey
        ? base + canonicalPath({ cat: loc.cat, area: districtKey })
        : base + canonicalPath({ cat: loc.cat });
      graph.push({
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Mapfix', item: base + '/' },
          {
            '@type': 'ListItem',
            position: 2,
            name: crumbName,
            item: crumbUrl,
          },
          { '@type': 'ListItem', position: 3, name: loc.title, item: seo.url },
        ],
      });
    }
  } else if (landing.cat) {
    const name = stripHeadingDecor(catalog[landing.cat]?.name || landing.cat);
    const crumbs = [{ '@type': 'ListItem', position: 1, name: 'Mapfix', item: base + '/' }];
    if (landing.area) {
      crumbs.push({
        '@type': 'ListItem',
        position: 2,
        name: areaName(landing.area),
        item: base + canonicalPath({ area: landing.area }),
      });
      crumbs.push({ '@type': 'ListItem', position: 3, name, item: base + canonicalPath({ cat: landing.cat, area: landing.area }) });
      if (landing.sub) {
        crumbs.push({ '@type': 'ListItem', position: 4, name: seo.h1, item: seo.url });
      }
    } else {
      crumbs.push({ '@type': 'ListItem', position: 2, name, item: base + canonicalPath({ cat: landing.cat }) });
      if (landing.sub) {
        crumbs.push({ '@type': 'ListItem', position: 3, name: seo.h1, item: seo.url });
      }
    }
    graph.push({ '@type': 'BreadcrumbList', itemListElement: crumbs });
    graph.push({
      '@type': 'Service',
      name: seo.h1,
      provider: { '@id': `${base}/#org` },
      areaServed: { '@type': 'City', name: areaName(landing.area) || 'Київ' },
      url: seo.url,
    });
    const listingLd = itemListForLanding(seo, landing, data?.mockLocations || []);
    if (listingLd) graph.push(listingLd);
    const local = areaServiceContent(seo, landing, buildListing(landing, data?.mockLocations || []));
    if (local && (Number(landing.page) || 1) === 1) {
      graph.push({
        '@type': 'FAQPage',
        mainEntity: local.faq.map((row) => ({
          '@type': 'Question',
          name: row.q,
          acceptedAnswer: { '@type': 'Answer', text: row.a },
        })),
      });
    }
  } else {
    const areaKey = resolveAreaKey(landing.area);
    if (areaKey && !landing.cat) {
      const base = siteBaseUrl();
      graph.push({
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Головна', item: `${base}/` },
          { '@type': 'ListItem', position: 2, name: 'Київ', item: `${base}/` },
          { '@type': 'ListItem', position: 3, name: areaName(areaKey), item: `${base}${canonicalPath({ area: areaKey })}` },
        ],
      });
      const hub = districtHubContent(landing, data);
      if (hub && (Number(landing.page) || 1) === 1) {
        graph.push({
          '@type': 'FAQPage',
          mainEntity: hub.faq.map((row) => ({
            '@type': 'Question',
            name: row.q,
            acceptedAnswer: { '@type': 'Answer', text: row.a },
          })),
        });
      }
    } else {
      graph.push({
        '@type': 'FAQPage',
        mainEntity: HOME_FAQ.map((row) => ({
          '@type': 'Question',
          name: row.q,
          acceptedAnswer: { '@type': 'Answer', text: row.a },
        })),
      });
    }
    const listingLd = itemListForLanding(seo, landing, data?.mockLocations || []);
    if (listingLd) graph.push(listingLd);
  }

  return { '@context': 'https://schema.org', '@graph': graph };
}

function listingLink(label, landing, locations) {
  const target = { loc: '', cat: landing.cat || '', area: landing.area || '', sub: landing.sub || '', page: 1 };
  if (locations && !isIndexableListing(target, locations)) return '';
  return `<li><a href="${escapeHtmlAttr(listingPath(target))}">${escapeHtml(label)}</a></li>`;
}

function crawlerHtml(seo, landing, data) {
  const catalog = data?.masterCatalog || {};
  const locs = Array.isArray(data?.mockLocations) ? data.mockLocations : [];
  if (landing.loc) {
    const loc = locs.find((row) => row && row.id === landing.loc);
    const invite = loc && (loc.claimInvite || (data?.claimInvites && data.claimInvites[loc.id]));
    return loc ? cardCrawlerHtml(seo, loc, catalog, locs, invite) : '';
  }

  const listing = buildListing(landing, locs);
  const place = landing.area ? areaName(landing.area) : '';
  const catLinks = Object.entries(catalog)
    .map(([key, cat]) => {
      const label = `${shortCategoryLabel(catalog, key)} ${areaAt(landing.area || '')}`;
      return listingLink(label, { cat: key, area: landing.area || '' }, locs);
    })
    .filter(Boolean)
    .join('');
  const areaLinks = SITEMAP_AREAS.map((key) =>
    listingLink(areaName(key), { area: key, cat: landing.cat || '', sub: landing.sub || '' }, locs)
  )
    .filter(Boolean)
    .join('');
  const intentLinks = PRIORITY_SUBS.map((row) => {
    const copy = SUB_COPY[`${row.cat}/${row.sub}`];
    const label = copy ? copy.h1(placeBit(landing.area)) : `${row.cat}/${row.sub}`;
    return listingLink(label, { cat: row.cat, sub: row.sub, area: landing.area || '' }, locs);
  })
    .filter(Boolean)
    .join('');
  const placeItems = listing.pageItems.map((row) => listingItemHtml(row, catalog)).join('');
  const where = placeBit(landing.area);
  const countLine = listing.filtered.length
    ? `<p>На карті зараз ${listing.filtered.length} ${placesWord(listing.filtered.length)}${landing.cat ? ' у цій категорії' : ''}${escapeHtml(where)}.</p>`
    : '<p>У цьому доборі поки немає карток. Додайте свій бізнес безкоштовно — без комісії з замовлень.</p>';
  const pagesNav = paginationNav(listing, landing);
  const visibleAbout = Boolean(seoAboutModel(seo, landing, data));
  const local = (Number(landing.page) || 1) === 1 && !visibleAbout ? areaServiceContent(seo, landing, listing) : null;
  const faq = local
    ? `<h2>Питання</h2>${local.faq.map((row) => `<h3>${escapeHtml(row.q)}</h3><p>${escapeHtml(row.a)}</p>`).join('')}`
    : !landing.cat && !visibleAbout && (Number(landing.page) || 1) === 1
      ? `<h2>Питання</h2>
  <h3>Як знайти сантехніка в Києві?</h3>
  <p>Оберіть категорію «Дім» або відкрийте сторінку сантехніка, порівняйте майстрів на карті й зателефонуйте напряму.</p>
  <h3>Чи є комісія?</h3>
  <p>Ні. Клієнт платить лише майстру. Пошук безкоштовний.</p>
  <h3>Як забрати картку закладу?</h3>
  <p>Відкрийте заклад і натисніть «Забрати картку». Підтвердження: код у Telegram або дзвінок на номер з картки.</p>`
      : '';

  const note = disclaimerParagraph(disclaimerCat(landing, data));
  return `<section id="seo-static" class="seo-static" aria-label="Каталог Mapfix">
  <p>${escapeHtml(seo.description)}</p>
  ${note}
  ${local ? `<p>${escapeHtml(local.intro)}</p>` : ''}
  ${countLine}
  <h2>Популярні запити</h2>
  <ul>${intentLinks}</ul>
  <h2>Послуги</h2>
  <ul>${catLinks}</ul>
  <h2>Райони поруч</h2>
  <ul>${areaLinks}</ul>
  ${placeItems ? `<h2>Майстри на карті</h2><ol>${placeItems}</ol>` : ''}
  ${pagesNav}
  ${siblingLinksHtml(landing, data)}
  ${faq}
</section>`;
}

function listingItemHtml(row, catalog) {
  const href = canonicalPath({ loc: row.id });
  const bits = [];
  if (row.address) bits.push(escapeHtml(row.address));
  const tel = phoneHref(row.phone);
  if (tel && hasPublicPhone(row)) {
    bits.push(`<a href="${escapeHtmlAttr(tel)}">${escapeHtml(String(row.phone).trim())}</a>`);
  }
  const rating = Number(row.rating);
  const reviews = Number(row.reviewsCount) || 0;
  if (Number.isFinite(rating) && rating > 0) {
    const reviewBit = reviews > 0 ? `, ${reviews} ${reviewsWord(reviews)}` : '';
    bits.push(`рейтинг ${rating.toFixed(1)}${reviewBit}`);
  }
  const snippet = clipMeta(publicCardText(row, catalog), 140);
  const extra = bits.length ? ` — ${bits.join(' · ')}` : '';
  const about = snippet ? `<span class="seo-card-snippet">${escapeHtml(snippet)}</span>` : '';
  return `<li><a href="${escapeHtmlAttr(href)}">${escapeHtml(row.title || 'Майстер')}</a>${extra}${about}</li>`;
}

function reviewsWord(n) {
  const abs = Math.abs(Number(n) || 0) % 100;
  const last = abs % 10;
  if (abs > 10 && abs < 20) return 'відгуків';
  if (last === 1) return 'відгук';
  if (last >= 2 && last <= 4) return 'відгуки';
  return 'відгуків';
}

function siblingLinksHtml(landing, data) {
  if (!landing || landing.loc || (Number(landing.page) || 1) !== 1) return '';
  const locs = visibleLocations(data?.mockLocations || []);
  const catalog = data?.masterCatalog || {};
  const blocks = [];
  if (landing.cat && landing.sub) {
    const siblings = Object.keys(catalog[landing.cat]?.subcats || {})
      .map((sub) => canonicalSubKey(landing.cat, sub))
      .filter((sub, index, list) => sub && sub !== canonicalSubKey(landing.cat, landing.sub) && list.indexOf(sub) === index)
      .map((sub) => {
        const target = { cat: landing.cat, sub, area: landing.area || '', page: 1 };
        if (!isIndexableListing(target, locs)) return '';
        const label = priorityServiceLabel(landing.cat, sub, landing.area || '', catalog);
        return `<li><a href="${escapeHtmlAttr(canonicalPath(target))}">${escapeHtml(label)}</a></li>`;
      })
      .filter(Boolean)
      .slice(0, 8);
    if (siblings.length) blocks.push(`<h2>Схожі послуги${escapeHtml(placeBit(landing.area))}</h2><ul>${siblings.join('')}</ul>`);
  }
  if (landing.cat) {
    const neighbors = SITEMAP_AREAS.filter((key) => key !== resolveAreaKey(landing.area))
      .map((key) => {
        const target = { cat: landing.cat, sub: landing.sub || '', area: key, page: 1 };
        if (!isIndexableListing(target, locs)) return '';
        const label = landing.sub
          ? priorityServiceLabel(landing.cat, landing.sub, key, catalog)
          : `${shortCategoryLabel(catalog, landing.cat)} ${areaAt(key)}`;
        return `<li><a href="${escapeHtmlAttr(canonicalPath(target))}">${escapeHtml(label)}</a></li>`;
      })
      .filter(Boolean);
    if (neighbors.length) {
      blocks.push(`<h2>Ця послуга в інших районах</h2><ul>${neighbors.join('')}</ul>`);
    }
  }
  return blocks.join('\n');
}

/**
 * Services of one district that already pass the index rule (at least MIN_AREA_LISTING cards and not the
 * same list as the city page). Counts come from the same public cards the listing shows.
 */
function areaServiceLinks(areaKey, data) {
  const catalog = data?.masterCatalog || {};
  const all = visibleLocations(data?.mockLocations || []);
  const inArea = all.filter((loc) => locationInArea(loc, areaKey));
  const tally = (list) => {
    const cats = new Map();
    const subs = new Map();
    for (const loc of list) {
      if (!loc.cat) continue;
      cats.set(loc.cat, (cats.get(loc.cat) || 0) + 1);
      for (const sub of new Set(Array.isArray(loc.subcats) ? loc.subcats : [])) {
        const key = `${loc.cat}/${sub}`;
        subs.set(key, (subs.get(key) || 0) + 1);
      }
    }
    return { cats, subs };
  };
  const here = tally(inArea);
  const city = tally(all);
  const ok = (count, cityCount) => count >= MIN_AREA_LISTING && count !== cityCount;
  const categories = [];
  const services = [];
  for (const [cat, row] of Object.entries(catalog)) {
    const catCount = here.cats.get(cat) || 0;
    if (ok(catCount, city.cats.get(cat) || 0)) {
      categories.push({
        cat,
        sub: '',
        count: catCount,
        label: `${shortCategoryLabel(catalog, cat)} ${areaAt(areaKey)}`,
        path: canonicalPath({ area: areaKey, cat }),
      });
    }
    for (const sub of Object.keys(row?.subcats || {})) {
      if (isDiscreetSub(cat, sub)) continue;
      const count = here.subs.get(`${cat}/${sub}`) || 0;
      if (!ok(count, city.subs.get(`${cat}/${sub}`) || 0)) continue;
      services.push({
        cat,
        sub,
        count,
        label: priorityServiceLabel(cat, sub, areaKey, catalog),
        path: canonicalPath({ area: areaKey, cat, sub }),
      });
    }
  }
  const byCount = (a, b) => b.count - a.count || a.label.localeCompare(b.label, 'uk');
  return { categories: categories.sort(byCount), services: services.sort(byCount), total: inArea.length };
}

/**
 * Content of the visible text block under the list. Null where there is no local text to show
 * (home, a city service page, a card, page 2 and later).
 */

/** Cities-level and home links: only pages that pass the index rule and have real cards, with their counts. */
function cityServiceLinks(landing, data) {
  const catalog = data?.masterCatalog || {};
  const all = visibleLocations(Array.isArray(data?.mockLocations) ? data.mockLocations : []);
  const count = (l) => buildListing({ ...l, page: 1 }, all).filtered.length;
  const ok = (l) => isIndexableListing({ ...l, page: 1 }, all);
  const subsOf = (cat) =>
    Object.keys(catalog[cat]?.subcats || {})
      .map((sub) => ({ cat, sub }))
      .filter((l) => !isDiscreetSub(l.cat, l.sub) && ok({ ...l, area: '' }))
      .map((l) => ({
        href: canonicalPath({ cat: l.cat, sub: l.sub }),
        label: priorityServiceLabel(l.cat, l.sub, '', catalog),
        count: count({ ...l, area: '' }),
      }));
  const byCount = (a, b) => b.count - a.count || a.label.localeCompare(b.label, 'uk');
  const districts = (l, labeler) =>
    SITEMAP_AREAS.filter((area) => ok({ ...l, area })).map((area) => ({
      href: canonicalPath({ ...l, area }),
      label: labeler(area),
    }));
  if (!landing.cat) {
    const categories = Object.keys(catalog)
      .filter((cat) => ok({ cat, sub: '', area: '' }))
      .map((cat) => ({
        href: canonicalPath({ cat }),
        label: `${shortCategoryLabel(catalog, cat)} у Києві`,
        count: count({ cat, sub: '', area: '' }),
      }))
      .sort(byCount);
    const popular = PRIORITY_SUBS.filter((l) => catalog[l.cat]?.subcats?.[l.sub] && ok({ ...l, area: '' }))
      .map((l) => ({
        href: canonicalPath(l),
        label: priorityServiceLabel(l.cat, l.sub, '', catalog),
        count: count({ ...l, area: '' }),
      }))
      .sort(byCount)
      .slice(0, 8);
    const denseDistrict = [];
    for (const row of PRIORITY_SUBS) {
      if (!catalog[row.cat]?.subcats?.[row.sub]) continue;
      for (const area of SITEMAP_AREAS) {
        const target = { ...row, area };
        if (!ok(target)) continue;
        denseDistrict.push({
          href: canonicalPath(target),
          label: priorityServiceLabel(row.cat, row.sub, area, catalog),
          count: count(target),
        });
      }
    }
    denseDistrict.sort(byCount);
    popular.push(...denseDistrict.slice(0, 8));
    const areas = SITEMAP_AREAS.filter((area) => ok({ area, cat: '', sub: '' })).map((area) => ({
      href: canonicalPath({ area }),
      label: `Майстри ${areaAt(area)}`,
    }));
    return { related: categories.concat(popular), extra: areas, total: all.length };
  }
  if (!landing.sub) {
    return {
      related: subsOf(landing.cat).sort(byCount),
      extra: districts({ cat: landing.cat, sub: '' }, (area) => `${shortCategoryLabel(catalog, landing.cat)} ${areaAt(area)}`).concat(
        PRIORITY_SUBS.filter((row) => row.cat === landing.cat)
          .flatMap((row) =>
            SITEMAP_AREAS.filter((area) => ok({ ...row, area })).map((area) => ({
              href: canonicalPath({ ...row, area }),
              label: priorityServiceLabel(row.cat, row.sub, area, catalog),
              count: count({ ...row, area }),
            }))
          )
          .sort(byCount)
          .slice(0, 6)
          .map((row) => ({ href: row.href, label: row.label }))
      ),
    };
  }
  return {
    related: subsOf(landing.cat)
      .filter((row) => row.href !== canonicalPath({ cat: landing.cat, sub: landing.sub }))
      .sort(byCount),
    extra: districts({ cat: landing.cat, sub: landing.sub }, (area) =>
      priorityServiceLabel(landing.cat, landing.sub, area, catalog)
    ),
  };
}

const HOME_FAQ = [
  {
    q: 'Як знайти сантехніка або майстра додому в Києві?',
    a: 'Відкрийте карту Mapfix, оберіть категорію або район і телефонуйте майстру напряму. Комісії за замовлення немає.',
  },
  {
    q: 'Чи бере Mapfix комісію з клієнта?',
    a: 'Ні. Клієнт платить лише майстру за роботу. Пошук на карті безкоштовний.',
  },
  {
    q: 'Як майстру забрати свій заклад з карти?',
    a: 'Відкрийте картку закладу і натисніть «Забрати картку». Підтвердження: код у Telegram або дзвінок на номер з картки.',
  },
];


function homeAboutModel(data) {
  const links = cityServiceLinks({ cat: '', sub: '', area: '' }, data);
  if (!links.total || !links.related.length) return null;
  const n = links.total;
  return {
    title: 'Про Mapfix',
    intro: `На карті Mapfix ${n} ${placesWord(n)} у Києві та районах. Оберіть категорію або район, дивіться контакти, адреси й графік на картках та телефонуйте майстру напряму. Mapfix не бере комісії.`,
    faq: HOME_FAQ,
    prices: null,
    related: links.related,
    extra: links.extra.map((row) => ({ href: row.href, label: row.label })),
    relatedTitle: 'Популярні запити',
    path: '/',
  };
}

function listingPhones(list, limit) {
  const phones = [];
  for (const loc of list || []) {
    if (!hasPublicPhone(loc)) continue;
    const phone = String(loc.phone).trim();
    if (!phones.includes(phone)) phones.push(phone);
    if (phones.length >= limit) break;
  }
  return phones;
}

function geoSentences(seo, landing, data, listing) {
  const n = listing.filtered.length;
  if (!n) return [];
  const catalog = data?.masterCatalog || {};
  const areaKey = resolveAreaKey(landing.area);
  const where = areaKey ? areaAt(areaKey) : 'у Києві';
  const directions = [];
  if (!landing.cat) {
    const counts = new Map();
    for (const loc of listing.filtered) {
      if (!loc.cat) continue;
      counts.set(loc.cat, (counts.get(loc.cat) || 0) + 1);
    }
    [...counts.entries()]
      .sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0]), 'uk'))
      .slice(0, 3)
      .forEach(([cat]) => directions.push(shortCategoryLabel(catalog, cat)));
  }
  const lead = landing.cat
    ? `${seo.h1}: ${n} ${placesWord(n)}.`
    : `Майстри та послуги ${where}: ${n} ${placesWord(n)}${directions.length ? `. Основні напрями: ${directions.join(', ')}` : ''}.`;
  const phones = listingPhones(listing.filtered, 3);
  const contact = phones.length
    ? `Прямі телефони з карток: ${phones.join(', ')}.`
    : 'Телефон і адреса є на картці кожного майстра.';
  return [lead, contact, '0% комісії, прямі телефони майстрів без посередників.'];
}

function districtHubContent(landing, data) {
  const areaKey = resolveAreaKey(landing?.area);
  if (!areaKey || landing.cat || landing.loc) return null;
  const listing = buildListing({ ...landing, area: areaKey, cat: '', sub: '', page: 1 }, data?.mockLocations || []);
  if (!listing.filtered.length) return null;
  const n = listing.filtered.length;
  const where = areaAt(areaKey);
  const phones = listingPhones(listing.filtered, 3);
  const phoneAnswer = phones.length
    ? `Наприклад: ${phones.join(', ')}. Відкрийте картку й телефонуйте майстру напряму.`
    : 'Відкрийте картку майстра: телефон і адреса вказані там.';
  return {
    listing,
    faq: [
      {
        q: `Скільки майстрів і послуг ${where}?`,
        a: `На Mapfix ${where} зараз ${n} ${placesWord(n)}. Список нижче зібраний саме для цього району.`,
      },
      {
        q: `Як зателефонувати майстру ${where}?`,
        a: phoneAnswer,
      },
      {
        q: `Чи бере Mapfix комісію ${where}?`,
        a: 'Ні. 0% комісії, прямі телефони майстрів без посередників.',
      },
    ],
  };
}

function seoAboutModel(seo, landing, data) {
  if (!landing || landing.loc || (Number(landing.page) || 1) !== 1) return null;
  if (!landing.cat && !landing.area) return homeAboutModel(data);
  const locs = Array.isArray(data?.mockLocations) ? data.mockLocations : [];
  const listing = buildListing(landing, locs);
  const areaKey = resolveAreaKey(landing.area);
  if (landing.area && !areaKey) return null;
  const local = areaServiceContent(seo, landing, listing);
  const links = areaKey ? areaServiceLinks(areaKey, data) : null;
  let title;
  let intro;
  let faq = [];
  if (local) {
    title = `Коротко: ${seo.h1}`;
    intro = local.intro;
    faq = local.faq;
  } else if (areaKey && !landing.cat && links) {
    if (!links.total) return null;
    const area = SEO_AREAS[areaKey];
    title = `Про Mapfix ${areaAt(areaKey)}`;
    intro = `Майстри та послуги ${areaAt(areaKey)}: ${links.total} ${placesWord(links.total)} у радіусі близько ${AREA_RADIUS_KM[areaKey]} км від центру району ${area.name}. Адреси, телефони й графік є на картках. Ви домовляєтесь напряму, Mapfix не бере комісії.`;
    faq = districtHubContent(landing, data)?.faq || [];
  } else if (!areaKey && landing.cat && landing.sub && listing.filtered.length) {
    const n = listing.filtered.length;
    title = `Коротко: ${seo.h1}`;
    intro = `${seo.h1}: ${n} ${placesWord(n)} на карті Mapfix. Контакти, адреси й графік є на картці кожного місця. Ви домовляєтесь напряму, Mapfix не бере комісії.`;
  } else {
    return null;
  }
  const related = [];
  if (links) {
    const self = canonicalPath({ area: areaKey, cat: landing.cat || '', sub: landing.sub || '' });
    const pool = landing.cat ? links.services.filter((row) => row.cat === landing.cat) : links.services;
    const rest = landing.cat ? links.services.filter((row) => !pool.includes(row)) : [];
    const list = landing.cat ? pool.concat(rest) : links.categories.concat(links.services);
    for (const row of list) {
      if (row.path === self) continue;
      related.push({ href: row.path, label: row.label, count: row.count });
      if (related.length >= 12) break;
    }
  }
  const extra = [];
  if (areaKey && landing.cat) {
    extra.push({
      href: canonicalPath({ area: areaKey }),
      label: `Усі послуги ${areaAt(areaKey)}`,
    });
  }
  if (areaKey && landing.cat) {
    const cityLanding = { loc: '', cat: landing.cat, area: '', sub: landing.sub || '', page: 1 };
    if (isIndexableListing(cityLanding, visibleLocations(locs))) {
      extra.push({
        href: canonicalPath(cityLanding),
        label: `${seoForCategory(landing.cat, catalogLabel(data, landing.cat), '', landing.sub || '', subLabel(data, landing.cat, landing.sub)).h1}`,
      });
    }
  }
  let relatedTitle = areaKey ? `Інші послуги ${areaAt(areaKey)}` : '';
  if (!areaKey && landing.cat) {
    const city = cityServiceLinks(landing, data);
    related.push(...city.related.slice(0, 12));
    extra.push(...city.extra.map((row) => ({ href: row.href, label: row.label })));
    relatedTitle = landing.sub ? 'Схожі послуги у Києві' : 'Послуги у Києві';
  }
  const prices = pagePriceHighlights(landing, listing);
  return {
    title,
    intro,
    faq,
    prices,
    related,
    extra,
    relatedTitle,
    path: canonicalPath({ area: areaKey, cat: landing.cat || '', sub: landing.sub || '' }),
    geo: geoSentences(seo, landing, data, listing),
  };
}

function catalogLabel(data, cat) {
  return data?.masterCatalog?.[cat]?.name || cat;
}

function subLabel(data, cat, sub) {
  return sub ? data?.masterCatalog?.[cat]?.subcats?.[sub]?.name || '' : '';
}

/** Visible block under the list on district and district service pages. Plain text, no 1px clip. */
function visibleSeoHtml(seo, landing, data) {
  const note = disclaimerParagraph(disclaimerCat(landing, data));
  const model = seoAboutModel(seo, landing, data);
  if (!model) return note;
  const faq = model.faq.length
    ? `<h3>Питання й відповіді</h3>
  <dl class="seo-about-faq">${model.faq
    .map((row) => `<dt>${escapeHtml(row.q)}</dt><dd>${escapeHtml(row.a)}</dd>`)
    .join('')}</dl>`
    : '';
  const priceBlock = model.prices
    ? `<h3>Послуги й ціни з карток</h3>
  <p class="seo-about-note">Майстри самі вказують ціни на своїх картках. Остаточну вартість уточнюйте телефоном.</p>
  ${model.prices.cards
    .map(
      (card) => `<div class="seo-about-prices"><a class="seo-about-card" href="${escapeHtmlAttr(card.href)}">${escapeHtml(card.title)}</a><ul>${card.rows
        .map((row) => `<li><span>${escapeHtml(row.name)}</span><b>${escapeHtml(row.price)}</b></li>`)
        .join('')}</ul></div>`
    )
    .join('')}`
    : '';
  const links = model.related.length
    ? `<h3>${escapeHtml(model.relatedTitle)}</h3>
  <ul class="seo-about-links">${model.related
    .map(
      (row) =>
        `<li><a href="${escapeHtmlAttr(row.href)}">${escapeHtml(row.label)} <span class="seo-about-count">${row.count}</span></a></li>`
    )
    .join('')}</ul>`
    : '';
  const extra = model.extra.length
    ? `<p class="seo-about-more">${model.extra
        .map((row) => `<a href="${escapeHtmlAttr(row.href)}">${escapeHtml(row.label)}</a>`)
        .join(' · ')}</p>`
    : '';
  const geo = Array.isArray(model.geo) && model.geo.length
    ? `<h3>Головне</h3>${model.geo.map((sentence) => `<p>${escapeHtml(sentence)}</p>`).join('')}`
    : '';
  return `<section id="seoAbout" class="seo-about" data-path="${escapeHtmlAttr(model.path)}" aria-label="Про цю сторінку">
  ${note}
  <h2>${escapeHtml(model.title)}</h2>
  <p>${escapeHtml(model.intro)}</p>
  ${geo}
  ${priceBlock}
  ${faq}
  ${links}
  ${extra}
  <p class="seo-about-cta"><a href="/register.html?role=provider">Надаєте послугу? Додайте картку безкоштовно</a></p>
</section>`;
}

function landingBootScript(landing) {
  const payload = {
    cat: landing.cat || null,
    area: landing.area || null,
    loc: landing.loc || null,
    sub: landing.sub || null,
  };
  return `window.__MAPFIX_LANDING=${JSON.stringify(payload)};`;
}

function injectSeoIntoHtml(html, seo, extras = {}) {
  const title = escapeHtmlAttr(seo.title);
  const description = escapeHtmlAttr(seo.description);
  const keywords = escapeHtmlAttr(seo.keywords);
  const url = escapeHtmlAttr(seo.url);
  const image = escapeHtmlAttr(seo.image || siteBaseUrl() + '/icon-512.png');
  const h1 = escapeHtml(seo.h1 || DEFAULT_SEO.h1);
  let out = String(html);
  out = out.replace(/<title>[^<]*<\/title>/i, `<title>${title}</title>`);
  out = out.replace(
    /<meta\s+name="description"\s+content="[^"]*"\s*\/?>/i,
    `<meta name="description" content="${description}">`
  );
  if (/<meta\s+name="keywords"/i.test(out)) {
    out = out.replace(
      /<meta\s+name="keywords"\s+content="[^"]*"\s*\/?>/i,
      `<meta name="keywords" content="${keywords}">`
    );
  }
  out = out.replace(
    /<meta\s+property="og:title"\s+content="[^"]*"\s*\/?>/i,
    `<meta property="og:title" content="${title}">`
  );
  out = out.replace(
    /<meta\s+property="og:description"\s+content="[^"]*"\s*\/?>/i,
    `<meta property="og:description" content="${description}">`
  );
  out = out.replace(
    /<meta\s+property="og:url"\s+content="[^"]*"\s*\/?>/i,
    `<meta property="og:url" content="${url}">`
  );
  if (/<meta\s+property="og:image"/i.test(out)) {
    out = out.replace(
      /<meta\s+property="og:image"\s+content="[^"]*"\s*\/?>/i,
      `<meta property="og:image" content="${image}">`
    );
  }
  if (/<link\s+rel="canonical"/i.test(out)) {
    out = out.replace(
      /<link\s+rel="canonical"\s+href="[^"]*"\s*\/?>/i,
      `<link rel="canonical" href="${url}">`
    );
  }
  out = out.replace(
    /<link\s+rel="alternate"\s+hreflang="uk"\s+href="[^"]*"\s*\/?>/i,
    `<link rel="alternate" hreflang="uk" href="${url}">`
  );
  out = out.replace(
    /<link\s+rel="alternate"\s+hreflang="x-default"\s+href="[^"]*"\s*\/?>/i,
    `<link rel="alternate" hreflang="x-default" href="${url}">`
  );
  if (/<meta\s+name="twitter:title"/i.test(out)) {
    out = out.replace(
      /<meta\s+name="twitter:title"\s+content="[^"]*"\s*\/?>/i,
      `<meta name="twitter:title" content="${title}">`
    );
  }
  if (/<meta\s+name="twitter:description"/i.test(out)) {
    out = out.replace(
      /<meta\s+name="twitter:description"\s+content="[^"]*"\s*\/?>/i,
      `<meta name="twitter:description" content="${description}">`
    );
  }
  if (/<meta\s+name="twitter:image"/i.test(out)) {
    out = out.replace(
      /<meta\s+name="twitter:image"\s+content="[^"]*"\s*\/?>/i,
      `<meta name="twitter:image" content="${image}">`
    );
  }
  out = out.replace(
    /<h1 class="nav-title" id="navTitle">[^<]*<\/h1>/i,
    `<h1 class="nav-title" id="navTitle">${h1}</h1>`
  );
  if (extras.jsonLd) {
    const json = JSON.stringify(extras.jsonLd).replace(/</g, '\\u003c');
    const tag = `<script type="application/ld+json">${json}</script>`;
    if (/<!--MAPFIX_JSONLD-->/.test(out)) {
      out = out.replace(/<!--MAPFIX_JSONLD-->/, tag);
    } else {
      out = out.replace(/<\/head>/i, `    ${tag}\n</head>`);
    }
  }
  if (extras.bootScript) {
    out = out.replace(/window\.__MAPFIX_LANDING\s*=\s*null;/, extras.bootScript);
  }
  if (/<!--MAPFIX_SEO_VISIBLE-->/.test(out)) {
    out = out.replace(/<!--MAPFIX_SEO_VISIBLE-->/, () => extras.visibleHtml || '');
  }
  if (extras.crawlerHtml) {
    if (/<!--MAPFIX_CRAWL-->/.test(out)) {
      out = out.replace(/<!--MAPFIX_CRAWL-->/, extras.crawlerHtml);
    } else {
      out = out.replace(/<body>/i, `<body>\n${extras.crawlerHtml}`);
    }
  }
  if (extras.noindex) {
    const robots = '<meta name="robots" content="noindex, follow">';
    if (/<meta\s+name="robots"/i.test(out)) {
      out = out.replace(/<meta\s+name="robots"\s+content="[^"]*"\s*\/?>/i, robots);
    } else {
      out = out.replace(/<\/head>/i, `    ${robots}\n</head>`);
    }
  }
  const paging = [];
  if (extras.prevUrl) paging.push(`<link rel="prev" href="${escapeHtmlAttr(extras.prevUrl)}">`);
  if (extras.nextUrl) paging.push(`<link rel="next" href="${escapeHtmlAttr(extras.nextUrl)}">`);
  if (paging.length) out = out.replace(/<\/head>/i, `    ${paging.join('\n    ')}\n</head>`);
  if (extras.landing && extras.seoData) {
    const footer = indexableFooterHtml(extras.landing, extras.seoData);
    if (/<footer class="site-footer"/i.test(out)) {
      out = out.replace(
        /<footer class="site-footer"[^>]*>[\s\S]*?<\/footer>/i,
        `<footer class="site-footer" id="siteFooter">${footer}</footer>`
      );
    }
  }
  return out;
}

function robotsTxt() {
  const base = siteBaseUrl();
  return [
    'User-agent: *',
    'Allow: /',
    'Disallow: /api/',
    '',
    'User-agent: meta-webindexer',
    'Allow: /',
    'Disallow: /api/',
    'Disallow: /register.html',
    'Disallow: /login.html',
    '',
    `Host: ${base.replace(/^https?:\/\//, '')}`,
    `Sitemap: ${base}/sitemap.xml`,
    '',
  ].join('\n');
}

const LEGACY_SITE_HOSTS = new Set(['mapfix-wine.vercel.app', 'www.mapfix-wine.vercel.app']);

function validSitemapDate(value) {
  const day = String(value || '').slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : '';
}

/**
 * 301 the bare apex to www only when the canonical host is already www.
 * A non-www PUBLIC_BASE_URL does not redirect (that would loop).
 * Requests that are already on www are left alone. The query string is kept.
 */
function apexHostRedirectUrl(hostname, originalUrl) {
  const host = String(hostname || '')
    .split(':')[0]
    .toLowerCase()
    .replace(/\.$/, '');
  if (!host || host === 'localhost' || host === '127.0.0.1') return '';
  let base;
  try {
    base = new URL(siteBaseUrl());
  } catch {
    return '';
  }
  const baseHost = base.hostname.toLowerCase();
  if (!baseHost.startsWith('www.')) return '';
  const apex = baseHost.slice(4);
  if (!apex || host !== apex) return '';
  const path = String(originalUrl || '/');
  if (!path.startsWith('/') || path.startsWith('//') || /[\r\n\\]/.test(path)) return '';
  return `${base.origin}${path}`;
}

function legacyHostRedirectUrl(hostname, originalUrl) {
  const host = String(hostname || '')
    .split(':')[0]
    .toLowerCase();
  if (!LEGACY_SITE_HOSTS.has(host)) return '';
  const base = siteBaseUrl();
  let baseHost = '';
  try {
    baseHost = new URL(base).hostname.toLowerCase();
  } catch {
    return '';
  }
  if (!baseHost || baseHost === host) return '';
  const path = String(originalUrl || '/');
  const suffix = path.startsWith('/') ? path : `/${path}`;
  return `${base}${suffix}`;
}

/** Same centre as the map’s initial setView in public/index.html. */
const KOTSYUBYNSKE = {
  slug: 'kotsyubynske',
  hubH1: 'Майстри та послуги в Коцюбинському',
  lat: 50.49,
  lng: 30.33,
  radiusKm: 3,
  mapZoom: 14,
};

const KOTSYUBYNSKE_CATEGORY_SLUGS = {
  beauty: 'krasa',
  auto: 'avtoservis',
  repair: 'remont',
  pets: 'tvaryny',
  home: 'dim',
  education: 'navchannia',
  sport: 'sport',
  rental: 'orenda',
  medical: 'medytsyna',
  food: 'yizha',
  furniture: 'mebli',
};

/** Search-intent pages that already exist as category/subcategory aliases. */
const KOTSYUBYNSKE_EXTRA_PAGES = [
  { slug: 'santekhnik', cat: 'home', sub: 'plumber', label: 'Сантехнік' },
  { slug: 'elektryk', cat: 'home', sub: 'electrician', label: 'Електрик' },
];

function isHiddenPlaceholderLocation(loc) {
  if (!loc || typeof loc !== 'object') return false;
  if (loc.demo === true || loc.isDemo === true || loc.placeholder === true || loc.hiddenFromPublic === true) {
    return true;
  }
  return DEMO_LOCATION_IDS.has(String(loc.id || ''));
}

function isPublicTestLocation(loc) {
  if (!loc || typeof loc !== 'object') return false;
  if (isHiddenPlaceholderLocation(loc)) return true;
  if (loc.isTest === true || loc.is_test === true) return true;
  const title = String(loc.title || '').replace(/\s+/g, ' ').trim();
  if (!title) return false;
  if (/^test\b/i.test(title)) return true;
  if (/^тестов/i.test(title)) return true;
  if (/\b(qa|admin)\s+biz\b/i.test(title)) return true;
  return false;
}

function haversineKm(lat1, lng1, lat2, lng2) {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return R * (2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

function translitSlug(value) {
  const map = {
    а: 'a', б: 'b', в: 'v', г: 'h', ґ: 'g', д: 'd', е: 'e', є: 'ie', ж: 'zh', з: 'z', и: 'y',
    і: 'i', ї: 'i', й: 'i', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's',
    т: 't', у: 'u', ф: 'f', х: 'kh', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'shch', ь: '', ю: 'iu', я: 'ia',
  };
  const slug = String(value || '')
    .toLowerCase()
    .split('')
    .map((ch) => (Object.prototype.hasOwnProperty.call(map, ch) ? map[ch] : ch))
    .join('')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'kategoriia';
}

function placesWord(count) {
  const n = Math.abs(Number(count) || 0);
  const mod100 = n % 100;
  const mod10 = n % 10;
  if (mod100 > 10 && mod100 < 20) return 'місць';
  if (mod10 === 1) return 'місце';
  if (mod10 >= 2 && mod10 <= 4) return 'місця';
  return 'місць';
}

function kotsyubynskeMapHref() {
  const { lat, lng, mapZoom } = KOTSYUBYNSKE;
  return `/?lat=${lat}&lng=${lng}&zoom=${mapZoom}`;
}

function addressMentionsKotsyubynske(loc) {
  return /коцюбинськ/i.test(String(loc?.address || ''));
}

function isNearKotsyubynske(loc) {
  const lat = Number(loc?.lat);
  const lng = Number(loc?.lng);
  if (Number.isFinite(lat) && Number.isFinite(lng)) {
    if (haversineKm(KOTSYUBYNSKE.lat, KOTSYUBYNSKE.lng, lat, lng) <= KOTSYUBYNSKE.radiusKm) return true;
  }
  return addressMentionsKotsyubynske(loc);
}

function publicKotsyubynskeLocations(locations) {
  return (locations || []).filter((loc) => {
    if (!loc || !loc.id || loc.deletedAt) return false;
    if (isPublicTestLocation(loc)) return false;
    return isNearKotsyubynske(loc);
  });
}

function localPageDefs(catalog) {
  const defs = [];
  const seen = new Set();
  for (const [key, cat] of Object.entries(catalog || {})) {
    const label = stripHeadingDecor(cat?.name) || key;
    let slug = KOTSYUBYNSKE_CATEGORY_SLUGS[key] || translitSlug(label);
    if (seen.has(slug)) slug = `${slug}-${translitSlug(key)}`;
    seen.add(slug);
    defs.push({ slug, cat: key, sub: '', label });
  }
  for (const extra of KOTSYUBYNSKE_EXTRA_PAGES) {
    if (!catalog?.[extra.cat]) continue;
    if (extra.sub && !catalog[extra.cat]?.subcats?.[extra.sub]) continue;
    if (seen.has(extra.slug)) continue;
    seen.add(extra.slug);
    defs.push({ slug: extra.slug, cat: extra.cat, sub: extra.sub, label: extra.label });
  }
  return defs;
}

function locationsForLocalPage(locations, def) {
  return publicKotsyubynskeLocations(locations).filter((loc) => {
    if (def?.cat && loc.cat !== def.cat) return false;
    if (def?.sub) {
      const subs = Array.isArray(loc.subcats) ? loc.subcats : [];
      if (!subs.includes(def.sub)) return false;
    }
    return true;
  });
}

function resolveKotsyubynskeSlug(catalog, raw) {
  const slug = String(raw || '').toLowerCase().trim();
  if (!slug) return { page: null };
  const defs = localPageDefs(catalog);
  const direct = defs.find((def) => def.slug === slug);
  if (direct) return { page: direct };
  const byCat = defs.find((def) => def.cat === slug && !def.sub);
  if (byCat) return { redirect: `/kotsyubynske/${byCat.slug}` };
  const alias = PATH_ALIASES[slug];
  if (alias) {
    const exact = defs.find((def) => def.cat === alias.cat && (def.sub || '') === (alias.sub || ''));
    if (exact) return { redirect: `/kotsyubynske/${exact.slug}` };
    const catPage = defs.find((def) => def.cat === alias.cat && !def.sub);
    if (catPage) return { redirect: `/kotsyubynske/${catPage.slug}` };
  }
  return null;
}

function kotsyubynskeSitemapPaths(catalog, locations) {
  const paths = ['/kotsyubynske'];
  for (const def of localPageDefs(catalog)) {
    if (locationsForLocalPage(locations, def).length) paths.push(`/kotsyubynske/${def.slug}`);
  }
  return paths;
}

function categoryLabelOf(catalog, catKey) {
  return stripHeadingDecor(catalog?.[catKey]?.name) || catKey || 'Послуга';
}

/** Catalog name without the bracketed tail: «Дім та Майстри (Все для дому)» becomes «Дім та Майстри». */
function shortCategoryLabel(catalog, catKey) {
  const label = categoryLabelOf(catalog, catKey)
    .replace(/\s*\([^)]*\)/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return label || categoryLabelOf(catalog, catKey);
}

function sortByTitle(list) {
  return list.slice().sort((a, b) => String(a.title || '').localeCompare(String(b.title || ''), 'uk'));
}

function phoneHref(phone) {
  const raw = String(phone || '').trim();
  if (!raw) return '';
  const href = raw.replace(/[^\d+]/g, '');
  return href ? `tel:${href}` : '';
}

function localBusinessNode(loc, catalog) {
  const base = siteBaseUrl();
  const node = {
    '@type': schemaBusinessType(loc),
    name: String(loc.title || 'Майстер'),
    url: `${base}/p/${encodeURIComponent(loc.id)}`,
  };
  const phone = String(loc.phone || '').trim();
  if (phone) node.telephone = phone;
  if (loc.address) {
    node.address = postalAddressFor(loc, String(loc.address));
  }
  const lat = Number(loc.lat);
  const lng = Number(loc.lng);
  if (Number.isFinite(lat) && Number.isFinite(lng)) {
    node.geo = { '@type': 'GeoCoordinates', latitude: lat, longitude: lng };
  }
  const catName = categoryLabelOf(catalog, loc.cat);
  if (catName) node.description = catName;
  return node;
}

function itemListJsonLd(name, url, locations, catalog) {
  return {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    name,
    url,
    itemListElement: locations.map((loc, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      item: localBusinessNode(loc, catalog),
    })),
  };
}

const LOCAL_PAGE_CSS = `
:root { --primary:#12c4b5; --dark:#0b0d10; --border:#e4e6eb; --bg:#eceef2; --ink:#0b0d10; --muted:#6b7280; }
* { box-sizing: border-box; }
body { margin:0; font-family:Manrope,"Segoe UI",sans-serif; background:var(--bg); color:var(--ink); }
a { color:inherit; }
.wrap { max-width:720px; margin:0 auto; padding:16px 16px 48px; }
.top { display:flex; align-items:center; justify-content:space-between; gap:12px; margin-bottom:18px; }
.brand { display:inline-flex; align-items:center; gap:8px; font-weight:800; text-decoration:none; font-size:18px; }
.brand i { width:28px; height:28px; border-radius:8px; background:var(--primary); display:inline-flex; align-items:center; justify-content:center; font-style:normal; font-size:14px; }
.crumb { font-size:13px; color:var(--muted); margin:0 0 8px; }
.crumb a { color:var(--ink); font-weight:700; }
h1 { font-size:1.55rem; line-height:1.25; margin:0 0 8px; }
.lead { margin:0 0 14px; color:#374151; line-height:1.45; }
.actions { display:flex; flex-wrap:wrap; gap:8px; margin:0 0 18px; }
.btn { display:inline-flex; align-items:center; justify-content:center; min-height:44px; padding:10px 14px; border-radius:12px; font-weight:800; text-decoration:none; text-align:center; }
.btn-primary { background:var(--primary); color:var(--dark); }
.btn-ghost { background:#fff; border:1px solid var(--border); }
.cats { list-style:none; padding:0; margin:0 0 8px; display:flex; flex-direction:column; gap:8px; }
.cats a { display:flex; justify-content:space-between; align-items:center; gap:12px; min-height:48px; padding:12px 14px; background:#fff; border:1px solid var(--border); border-radius:14px; text-decoration:none; font-weight:800; }
.count { color:var(--muted); font-weight:700; font-size:14px; white-space:nowrap; }
h2 { font-size:1.15rem; margin:22px 0 10px; }
.cards { display:flex; flex-direction:column; gap:10px; }
.card { background:#fff; border:1px solid var(--border); border-radius:16px; padding:14px; }
.card h3 { font-size:1.05rem; margin:0 0 6px; line-height:1.3; }
.card h3 a { text-decoration:none; font-weight:800; }
.card p { margin:0; color:#374151; font-size:14px; line-height:1.45; }
.card .phone { margin-top:6px; }
.card .phone a { font-weight:800; text-decoration:none; }
.page-foot { margin-top:28px; font-size:13px; color:var(--muted); }
.page-foot a { font-weight:700; }
.empty { background:#fff; border:1px dashed var(--border); border-radius:16px; padding:16px; }
@media (max-width:420px) {
  h1 { font-size:1.35rem; }
  .actions { flex-direction:column; }
  .btn { width:100%; }
}
`;

function renderLocalPageDocument({ title, description, canonicalPath: path, h1, body, noindex, jsonLd, omitCanonical, footerHtml }) {
  const base = siteBaseUrl();
  const canonical = path ? `${base}${path}` : '';
  const canonicalTag = omitCanonical || !canonical ? '' : `<link rel="canonical" href="${escapeHtmlAttr(canonical)}">`;
  const robots = noindex ? '<meta name="robots" content="noindex, follow">' : '<meta name="robots" content="index, follow">';
  const ld = jsonLd
    ? `<script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g, '\\u003c')}</script>`
    : '';
  const footer = footerHtml || '<footer class="page-foot"><a href="/">На карту</a> · <a href="/kotsyubynske">Коцюбинське</a></footer>';
  return `<!DOCTYPE html>
<html lang="uk">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<meta name="description" content="${escapeHtmlAttr(description)}">
${canonicalTag}
${robots}
<meta property="og:title" content="${escapeHtmlAttr(title)}">
<meta property="og:description" content="${escapeHtmlAttr(description)}">
<meta property="og:type" content="website">
<meta property="og:locale" content="uk_UA">
<meta property="og:url" content="${escapeHtmlAttr(canonical)}">
<meta property="og:site_name" content="Mapfix">
<meta name="theme-color" content="#12c4b5">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Manrope:wght@500;700;800&display=swap" rel="stylesheet">
<style>${LOCAL_PAGE_CSS}</style>
${ld}
</head>
<body>
<div class="wrap">
<header class="top">
  <a class="brand" href="/"><i>M</i>Mapfix</a>
</header>
${body}
${footer}
</div>
</body>
</html>`;
}

function locationCardHtml(loc, catalog) {
  const href = `/p/${encodeURIComponent(loc.id)}`;
  const name = loc.title || 'Майстер';
  const cat = categoryLabelOf(catalog, loc.cat);
  const phone = String(loc.phone || '').trim();
  const tel = phoneHref(phone);
  const phoneHtml = phone
    ? `<p class="phone">${tel ? `<a href="${escapeHtmlAttr(tel)}">${escapeHtml(phone)}</a>` : escapeHtml(phone)}</p>`
    : '';
  return `<article class="card">
  <h3><a href="${escapeHtmlAttr(href)}">${escapeHtml(name)}</a></h3>
  <p>${escapeHtml(cat)}</p>
  ${phoneHtml}
</article>`;
}

function renderKotsyubynskeHub({ catalog, locations } = {}) {
  const nearby = sortByTitle(publicKotsyubynskeLocations(locations));
  const groups = localPageDefs(catalog)
    .map((def) => ({ def, count: locationsForLocalPage(locations, def).length }))
    .filter((row) => row.count > 0)
    .sort((a, b) => b.count - a.count || a.def.label.localeCompare(b.def.label, 'uk'));
  const catList = groups.length
    ? `<ul class="cats">${groups
        .map(
          ({ def, count }) =>
            `<li><a href="/kotsyubynske/${escapeHtmlAttr(def.slug)}"><span>${escapeHtml(def.label)}</span><span class="count">${count} ${placesWord(count)}</span></a></li>`
        )
        .join('')}</ul>`
    : '<p class="empty">Поки немає категорій із закладами поруч. Можна додати свій бізнес безкоштовно.</p>';
  const cards = nearby.length
    ? `<h2>Заклади поруч</h2><div class="cards">${nearby.map((loc) => locationCardHtml(loc, catalog)).join('')}</div>`
    : '';
  const description =
    'Майстри та послуги в Коцюбинському: краса, автосервіс, сантехнік, електрик. Телефони закладів поруч на Mapfix — без комісій.';
  const body = `<p class="crumb"><a href="/">Mapfix</a> · Коцюбинське</p>
<h1>${escapeHtml(KOTSYUBYNSKE.hubH1)}</h1>
<p class="lead">${nearby.length} ${placesWord(nearby.length)} у смт Коцюбинське та в радіусі ${KOTSYUBYNSKE.radiusKm} км. Телефонуйте напряму, без комісій.</p>
<div class="actions"><a class="btn btn-ghost" href="${escapeHtmlAttr(kotsyubynskeMapHref())}">Показати на карті</a></div>
<h2>Категорії</h2>
${catList}
${cards}`;
  return {
    noindex: false,
    html: renderLocalPageDocument({
      title: KOTSYUBYNSKE.hubH1,
      description,
      canonicalPath: '/kotsyubynske',
      body,
    }),
  };
}

function renderKotsyubynskeCategory({ catalog, locations, slug } = {}) {
  const resolved = resolveKotsyubynskeSlug(catalog, slug);
  if (!resolved) return null;
  if (resolved.redirect) return { redirect: resolved.redirect };
  const def = resolved.page;
  const list = sortByTitle(locationsForLocalPage(locations, def));
  const h1 = `${def.label} у Коцюбинському`;
  const empty = list.length === 0;
  const description = empty
    ? `${h1}. Додайте свій бізнес безкоштовно на Mapfix — без комісії з замовлень.`
    : `${h1}: ${list.length} ${placesWord(list.length)}. Адреси й телефони на Mapfix, дзвоніть напряму без комісії.`;
  const cards = empty
    ? '<p class="empty">У цій категорії поки немає карток поруч із Коцюбинським.</p>'
    : `<div class="cards">${list.map((loc) => locationCardHtml(loc, catalog)).join('')}</div>`;
  const body = `<p class="crumb"><a href="/">Mapfix</a> · <a href="/kotsyubynske">Коцюбинське</a></p>
<h1>${escapeHtml(h1)}</h1>
<p class="lead">${escapeHtml(description)}</p>
<div class="actions">
  <a class="btn btn-primary" href="/register.html?role=provider">Додати свій бізнес безкоштовно</a>
  <a class="btn btn-ghost" href="${escapeHtmlAttr(kotsyubynskeMapHref())}">Показати на карті</a>
</div>
${cards}`;
  const canonicalPath = `/kotsyubynske/${def.slug}`;
  return {
    noindex: empty,
    html: renderLocalPageDocument({
      title: h1,
      description,
      canonicalPath,
      body,
      noindex: empty,
      jsonLd: empty ? null : itemListJsonLd(h1, `${siteBaseUrl()}${canonicalPath}`, list, catalog),
    }),
  };
}

function renderKotsyubynskeNotFound() {
  return renderLocalPageDocument({
    title: 'Сторінку не знайдено | Mapfix',
    description: 'Такої категорії в Коцюбинському на Mapfix немає.',
    canonicalPath: '/kotsyubynske',
    noindex: true,
    body: `<h1>Сторінку не знайдено</h1>
<p class="lead">Такої категорії немає. Поверніться до списку майстрів у Коцюбинському.</p>
<div class="actions"><a class="btn btn-primary" href="/kotsyubynske">Майстри в Коцюбинському</a></div>`,
  });
}

function locationAreaKeys(loc) {
  if (!loc) return [];
  const address = String(loc.address || '');
  const named = [];
  const inRadius = [];
  for (const key of SITEMAP_AREAS) {
    const area = SEO_AREAS[key];
    const radius = AREA_RADIUS_KM[key];
    if (!area || !radius) continue;
    if (AREA_ADDRESS_RE[key] && AREA_ADDRESS_RE[key].test(address)) named.push(key);
    const lat = Number(loc.lat);
    const lng = Number(loc.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    const distance = haversineKm(area.lat, area.lng, lat, lng);
    if (distance <= radius) inRadius.push({ key, distance });
  }
  inRadius.sort((a, b) => a.distance - b.distance);
  const hits = new Set(named);
  if (inRadius.length) hits.add(inRadius[0].key);
  return SITEMAP_AREAS.filter((key) => hits.has(key));
}

function locationInArea(loc, areaKey) {
  const key = resolveAreaKey(areaKey);
  if (!key) return false;
  return locationAreaKeys(loc).includes(key);
}

/**
 * One district for a card. Address text wins when it names a district.
 * Otherwise the nearest centre that covers the point. Anything else is Kyiv.
 * Returns a stable key: sviatoshyn | borshchahivka | akademmistechko | kotsiubynske | kyiv.
 */
function primaryDistrict(loc) {
  if (!loc || typeof loc !== 'object') return 'kyiv';
  const address = String(loc.address || '');
  const named = SITEMAP_AREAS.filter((key) => AREA_ADDRESS_RE[key] && AREA_ADDRESS_RE[key].test(address));
  const lat = Number(loc.lat);
  const lng = Number(loc.lng);
  const hasPoint = Number.isFinite(lat) && Number.isFinite(lng);
  const pool = named.length ? named : SITEMAP_AREAS;
  if (hasPoint) {
    let best = null;
    for (const key of pool) {
      const area = SEO_AREAS[key];
      const radius = AREA_RADIUS_KM[key];
      if (!area || !radius) continue;
      const distance = haversineKm(area.lat, area.lng, lat, lng);
      if (!named.length && distance > radius) continue;
      if (!best || distance < best.distance) best = { key, distance };
    }
    if (best) return best.key;
  }
  if (named.length) return named[0];
  return 'kyiv';
}

function visibleLocations(locations) {
  return (locations || []).filter(
    (loc) => loc && loc.id && !loc.trashed && !loc.deletedAt && !isPublicTestLocation(loc)
  );
}

function locationMatchesListing(loc, landing) {
  if (!loc) return false;
  if (locationIsDiscreet(loc) && !listingAllowsDiscreet(landing)) return false;
  if (landing.cat && loc.cat !== landing.cat) return false;
  if (landing.sub && !subKeysMatch(loc.cat || landing.cat, landing.sub, loc.subcats)) return false;
  if (landing.area && !locationInArea(loc, landing.area)) return false;
  return true;
}

function sameLocationIds(a, b) {
  if (a.length !== b.length) return false;
  const ids = new Set(b.map((loc) => loc.id));
  return a.every((loc) => ids.has(loc.id));
}

function buildListing(landing, locations) {
  const all = visibleLocations(locations);
  const filtered = sortByTitle(all.filter((loc) => locationMatchesListing(loc, landing)));
  const page = Math.max(1, Number(landing.page) || 1);
  const pages = Math.max(1, Math.ceil(filtered.length / LISTING_PAGE_SIZE) || 1);
  const outOfRange = page > 1 && (page - 1) * LISTING_PAGE_SIZE >= filtered.length;
  const pageItems = outOfRange ? [] : filtered.slice((page - 1) * LISTING_PAGE_SIZE, page * LISTING_PAGE_SIZE);
  let noindex = false;
  // A category or service nobody has filled yet is a live page, but not one to index.
  if (!landing.loc && filtered.length === 0 && (landing.cat || landing.sub || landing.area)) noindex = true;
  if (landing.area && !landing.loc) {
    if (filtered.length < MIN_AREA_LISTING) noindex = true;
    else {
      const city = all.filter((loc) => locationMatchesListing(loc, { ...landing, area: '' }));
      if (sameLocationIds(filtered, city)) noindex = true;
    }
  }
  const pageUrl = (n) => canonicalUrl({ ...landing, loc: landing.loc || '', page: n });
  return {
    filtered,
    pageItems,
    page,
    pages,
    noindex,
    outOfRange,
    prevUrl: page > 1 && !outOfRange ? pageUrl(page - 1) : '',
    nextUrl: page < pages && !outOfRange ? pageUrl(page + 1) : '',
  };
}

function isIndexableListing(landing, locations) {
  if (landing.loc) {
    return visibleLocations(locations).some((loc) => loc.id === landing.loc);
  }
  return !buildListing({ ...landing, page: 1 }, locations).noindex;
}

function subcatLabel(catalog, cat, subKey) {
  const named = catalog?.[cat]?.subcats?.[subKey]?.name;
  if (named) return stripHeadingDecor(named);
  return String(subKey || '')
    .replace(/^custom_/, '')
    .replace(/_/g, ' ')
    .trim();
}

function similarLocations(loc, locations, limit) {
  const rest = visibleLocations(locations).filter((row) => row.id !== loc.id && !locationIsDiscreet(row));
  const lat = Number(loc.lat);
  const lng = Number(loc.lng);
  return rest
    .map((row) => {
      const distance =
        Number.isFinite(lat) && Number.isFinite(lng)
          ? haversineKm(lat, lng, Number(row.lat), Number(row.lng))
          : 9999;
      return { row, distance, sameCat: row.cat === loc.cat ? 0 : 1 };
    })
    .sort(
      (a, b) =>
        a.sameCat - b.sameCat ||
        a.distance - b.distance ||
        String(a.row.title || '').localeCompare(String(b.row.title || ''), 'uk')
    )
    .slice(0, limit)
    .map((entry) => entry.row);
}

/**
 * District subcategory URL when that listing is indexable, otherwise the city
 * URL /kyiv/<cat>/<sub>. Empty when the route would be noindex or is not a catalog sub.
 */
function indexableServicePath(loc, subKey, catalog, locations) {
  if (!loc || !loc.cat || !subKey) return '';
  if (!catalog?.[loc.cat]?.subcats?.[subKey]) return '';
  for (const area of preferredAreaKeys(loc)) {
    if (isIndexableListing({ loc: '', cat: loc.cat, area, sub: subKey, page: 1 }, locations)) {
      return canonicalPath({ cat: loc.cat, area, sub: subKey });
    }
  }
  if (isIndexableListing({ loc: '', cat: loc.cat, area: '', sub: subKey, page: 1 }, locations)) {
    return canonicalPath({ cat: loc.cat, sub: subKey });
  }
  return '';
}

function cardClaimRegisterHref(loc) {
  return claimInvite.cardClaimRegisterHref(loc);
}

const CARD_NEARBY_LINKS = [
  { href: '/kyiv/beauty/hair', label: 'Перукар' },
  { href: '/kyiv/beauty/nails', label: 'Манікюр' },
  { href: '/kyiv/repair', label: 'Ремонт' },
];

function cardNearbyCtaHtml(loc, invite) {
  return claimInvite.cardNearbyCtaHtml(loc, invite);
}

function cardCrawlerHtml(seo, loc, catalog, locations, invite) {
  const catName = categoryLabelOf(catalog, loc.cat);
  const districtKey = indexableDistrictCategory(loc, locations);
  const catBits = [];
  if (districtKey) {
    catBits.push(
      `<a href="${escapeHtmlAttr(canonicalPath({ cat: loc.cat, area: districtKey }))}">${escapeHtml(
        `${shortCategoryLabel(catalog, loc.cat)} ${areaAt(districtKey)}`
      )}</a>`
    );
  }
  if (loc.cat && isIndexableListing({ loc: '', cat: loc.cat, area: '', sub: '', page: 1 }, locations)) {
    catBits.push(
      `<a href="${escapeHtmlAttr(canonicalPath({ cat: loc.cat }))}">${escapeHtml(`${catName} у Києві`)}</a>`
    );
  }
  const seenSubs = new Set();
  const serviceItems = [];
  for (const rawKey of Array.isArray(loc.subcats) ? loc.subcats : []) {
    const subKey = String(rawKey || '').trim();
    if (!subKey || seenSubs.has(subKey)) continue;
    seenSubs.add(subKey);
    const name = subcatLabel(catalog, loc.cat, subKey);
    if (!name) continue;
    const href = indexableServicePath(loc, subKey, catalog, locations);
    const label = escapeHtml(name);
    serviceItems.push(href ? `<li><a href="${escapeHtmlAttr(href)}">${label}</a></li>` : `<li>${label}</li>`);
  }
  const prices = Object.entries(loc.prices || {}).filter(([name, value]) => String(name || '').trim() && String(value || '').trim());
  const schedule = Object.entries(loc.schedule || {}).filter(([day, hours]) => String(day || '').trim() && String(hours || '').trim());
  const description = publicCardText(loc, catalog);
  const phone = String(loc.phone || '').trim();
  const tel = phoneHref(phone);
  const areas = locationAreaKeys(loc).filter((key) =>
    isIndexableListing({ area: key, cat: '', sub: '', page: 1 }, locations)
  );
  const similar = similarLocations(loc, locations, 6);
  // MapFix reviews only. Google Maps bodies stay out of #seo-static.
  const reviews = mapfixReviews(loc);
  const serviceHtml = serviceItems.length ? `<h2>Послуги</h2><ul>${serviceItems.join('')}</ul>` : '';
  const priceHtml = prices.length
    ? `<h2>Ціни</h2><ul>${prices
        .map(([name, value]) => `<li>${escapeHtml(name)} — ${escapeHtml(value)}</li>`)
        .join('')}</ul>`
    : '';
  const scheduleHtml = schedule.length
    ? `<h2>Графік</h2><ul>${schedule
        .map(([day, hours]) => `<li>${escapeHtml(day)}: ${escapeHtml(hours)}</li>`)
        .join('')}</ul>`
    : loc.workingHours
      ? `<h2>Графік</h2><p>${escapeHtml(loc.workingHours)}</p>`
      : '';
  const descriptionHtml = description ? `<h2>Опис</h2><p>${escapeHtml(description)}</p>` : '';
  const phoneHtml = phone
    ? `<p>Телефон: ${tel ? `<a href="${escapeHtmlAttr(tel)}">${escapeHtml(phone)}</a>` : escapeHtml(phone)}</p>`
    : '';
  const areaHtml = areas.length
    ? `<p>Район: ${areas
        .map((key) => `<a href="${escapeHtmlAttr(canonicalPath({ area: key }))}">${escapeHtml(areaName(key))}</a>`)
        .join(', ')}</p>`
    : '';
  const reviewHtml = reviews.length
    ? `<h2>Відгуки на Mapfix</h2><ul>${reviews
        .map((review) => `<li>${escapeHtml(review.rating)} з 5. ${escapeHtml(review.text)}</li>`)
        .join('')}</ul>`
    : '';
  const similarHtml = similar.length
    ? `<h2>Схожі поруч</h2><ul>${similar
        .map((row) => `<li><a href="${escapeHtmlAttr(canonicalPath({ loc: row.id }))}">${escapeHtml(row.title || 'Майстер')}</a></li>`)
        .join('')}</ul>`
    : '';
  const note = disclaimerParagraph(loc?.cat);
  return `<section id="seo-static" class="seo-static" aria-label="Картка майстра">
  <p>${escapeHtml(seo.description)}</p>
  ${note}
  ${catBits.length ? `<p>Категорія: ${catBits.join(', ')}</p>` : ''}
  ${loc.address ? `<p>Адреса: ${escapeHtml(loc.address)}</p>` : ''}
  ${areaHtml}
  ${phoneHtml}
  ${descriptionHtml}
  ${serviceHtml}
  ${priceHtml}
  ${scheduleHtml}
  ${reviewHtml}
  ${similarHtml}
  ${cardNearbyCtaHtml(loc, invite)}
</section>`;
}

function footerContext(landing, locs) {
  if (landing?.loc) {
    const loc = locs.find((row) => row && row.id === landing.loc);
    if (!loc) return { area: '', cat: '', sub: '' };
    const keys = preferredAreaKeys(loc);
    return { area: keys[0] || '', cat: loc.cat || '', sub: '' };
  }
  return { area: landing?.area || '', cat: landing?.cat || '', sub: landing?.sub || '' };
}

function priorityServiceLabel(cat, sub, areaKey, catalog) {
  const copy = SUB_COPY[`${cat}/${sub}`];
  if (copy) return copy.h1(placeBit(areaKey));
  const name = subcatLabel(catalog, cat, sub);
  return SEO_AREAS[areaKey] ? `${name} ${areaAt(areaKey)}` : name;
}

/**
 * Visible footer: neighbouring districts of the same category, plus up to 8
 * priority services of this district. Only URLs that already pass the index
 * threshold. No new districts and no full Kyiv category dump.
 */
function indexableFooterHtml(landing, data) {
  const locs = visibleLocations(data?.mockLocations || []);
  const catalog = data?.masterCatalog || {};
  const context = footerContext(landing, locs);
  const selfHref = landing?.loc
    ? canonicalPath({ loc: landing.loc })
    : canonicalPath({ cat: landing?.cat || '', area: landing?.area || '', sub: landing?.sub || '' });
  const links = [];
  const seen = new Set();

  function add(target, label) {
    const text = String(label || '').trim();
    if (!text) return false;
    const clean = { loc: '', cat: target.cat || '', area: target.area || '', sub: target.sub || '' };
    if (!isIndexableListing({ ...clean, page: 1 }, locs)) return false;
    const href = canonicalPath(clean);
    if (!href || href === selfHref || seen.has(href)) return false;
    seen.add(href);
    links.push({ href, label: text });
    return true;
  }

  function addPriorityServices(area, currentCat) {
    const ordered = [];
    if (currentCat) {
      for (const row of PRIORITY_SUBS) {
        if (row.cat === currentCat) ordered.push(row);
      }
    }
    for (const row of PRIORITY_SUBS) {
      if (!currentCat || row.cat !== currentCat) ordered.push(row);
    }
    let added = 0;
    for (const row of ordered) {
      if (added >= 8) break;
      const label = priorityServiceLabel(row.cat, row.sub, area, catalog);
      if (add({ area, cat: row.cat, sub: row.sub }, label)) added += 1;
    }
  }

  const { area, cat, sub } = context;
  if (!area && !cat) {
    for (const key of SITEMAP_AREAS) {
      add({ area: key }, `Майстри ${areaAt(key)}`);
    }
  } else if (area && !cat) {
    for (const key of SITEMAP_AREAS) {
      if (key === area) continue;
      add({ area: key }, `Майстри ${areaAt(key)}`);
    }
    addPriorityServices(area, '');
  } else if (cat && !area) {
    for (const key of SITEMAP_AREAS) {
      const label = sub
        ? priorityServiceLabel(cat, sub, key, catalog)
        : `${shortCategoryLabel(catalog, cat)} ${areaAt(key)}`;
      add({ area: key, cat, sub: sub || '' }, label);
    }
  } else {
    for (const key of SITEMAP_AREAS) {
      if (key === area) continue;
      const label = sub
        ? priorityServiceLabel(cat, sub, key, catalog)
        : `${shortCategoryLabel(catalog, cat)} ${areaAt(key)}`;
      add({ area: key, cat, sub: sub || '' }, label);
    }
    addPriorityServices(area, cat);
  }

  if (!links.length) return '';
  const items = links
    .map((link) => `<li><a href="${escapeHtmlAttr(link.href)}">${escapeHtml(link.label)}</a></li>`)
    .join('');
  return `<nav aria-label="Райони і послуги"><ul>${items}</ul></nav>`;
}

function paginationNav(listing, landing) {
  if (!listing || listing.pages <= 1) return '';
  const links = [];
  for (let page = 1; page <= listing.pages; page += 1) {
    const href = listingPath({ ...landing, page });
    if (page === listing.page) links.push(`<li><span aria-current="page">Сторінка ${page}</span></li>`);
    else links.push(`<li><a href="${escapeHtmlAttr(href)}">Сторінка ${page}</a></li>`);
  }
  return `<nav aria-label="Сторінки каталогу"><ol>${links.join('')}</ol></nav>`;
}

function postalAddressFor(loc, streetAddress) {
  const locality = addressLocalityFor(loc);
  const node = {
    '@type': 'PostalAddress',
    streetAddress,
    addressLocality: locality,
    addressCountry: 'UA',
  };
  if (locality === 'Коцюбинське') node.addressRegion = 'Київська область';
  return node;
}

function businessListNode(loc) {
  const node = {
    '@type': 'LocalBusiness',
    name: String(loc.title || 'Майстер'),
    url: `${siteBaseUrl()}${canonicalPath({ loc: loc.id })}`,
  };
  const phone = String(loc.phone || '').trim();
  if (phone) node.telephone = phone;
  if (loc.address) {
    node.address = postalAddressFor(loc, String(loc.address));
  }
  return node;
}

function itemListForLanding(seo, landing, locations) {
  if (landing.loc) return null;
  const listing = buildListing(landing, locations);
  if (!listing.pageItems.length) return null;
  return {
    '@type': 'ItemList',
    name: seo.h1,
    url: seo.url,
    numberOfItems: listing.pageItems.length,
    itemListElement: listing.pageItems.map((loc, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      item: businessListNode(loc),
    })),
  };
}

function splitPath(pathname) {
  return normalizePath(pathname)
    .split('/')
    .filter(Boolean)
    .map((part) => {
      try {
        return decodeURIComponent(part);
      } catch {
        return part;
      }
    });
}

function parsePageQuery(query) {
  if (!query || query.page == null || query.page === '') return { page: 1 };
  const raw = Array.isArray(query.page) ? query.page[0] : String(query.page);
  if (!/^[1-9]\d*$/.test(raw)) return { invalid: true };
  const page = Number(raw);
  if (page > 500) return { invalid: true };
  return { page };
}

function classifyKyivParts(parts, catalog) {
  if (parts.length === 1) return { landing: { loc: '', cat: '', area: '', sub: '' } };
  if (parts.length > 4) return { notFound: true };
  const a = String(parts[1] || '').toLowerCase();
  const b = parts[2] ? String(parts[2]).toLowerCase() : '';
  const c = parts[3] ? String(parts[3]).toLowerCase() : '';
  const cats = catalogKeysFrom(catalog);
  const areaA = resolveAreaKey(a);
  const aliasA = resolvePathAlias(a);
  const aliasB = b ? resolvePathAlias(b) : null;
  let area = '';
  let cat = '';
  let sub = '';
  if (areaA) {
    area = areaA;
    if (b) {
      if (cats.has(b)) {
        cat = b;
        if (c) {
          if (!catalog?.[cat]?.subcats?.[c]) return { notFound: true };
          sub = c;
        }
      } else if (aliasB && !c) {
        cat = aliasB.cat;
        sub = aliasB.sub || '';
        if (!cats.has(cat)) return { notFound: true };
        if (sub && !catalog?.[cat]?.subcats?.[sub]) return { notFound: true };
      } else {
        return { notFound: true };
      }
    } else if (c) {
      return { notFound: true };
    }
  } else if (aliasA && !b && !c) {
    cat = aliasA.cat;
    sub = aliasA.sub || '';
    if (!cats.has(cat)) return { notFound: true };
    if (sub && !catalog?.[cat]?.subcats?.[sub]) return { notFound: true };
  } else if (cats.has(a)) {
    cat = a;
    if (b) {
      if (!catalog?.[cat]?.subcats?.[b]) return { notFound: true };
      sub = b;
    }
    if (c) return { notFound: true };
  } else {
    return { notFound: true };
  }
  return { landing: { loc: '', cat, area, sub } };
}

function resolveSeoRequest({ pathname, query, catalog, locations } = {}) {
  const path = normalizePath(pathname);
  const parts = splitPath(path);
  const pageInfo = parsePageQuery(query);
  const withKeep = (target) => {
    const keep = keepTrackingQuery(query);
    return target + (keep ? `?${keep}` : '');
  };
  const retired = retiredPathRedirect(path);
  if (retired) return { redirect: withKeep(retired) };
  const metro = metroPathRedirect(path);
  if (metro) return { redirect: withKeep(metro) };

  if (path === '/' || path === '/index.html') {
    if (pageInfo.invalid) return { notFound: true };
    if (shouldRedirectLegacy(path === '/index.html' ? '/' : path, query) || path === '/index.html') {
      const parsed = parseLanding({ pathname: '/', query, catalog });
      return { redirect: withKeep(canonicalPath(parsed)) };
    }
    if (String(query?.page || '') === '1') return { redirect: withKeep('/') };
    const landing = { loc: '', cat: '', area: '', sub: '', page: pageInfo.page || 1 };
    const listing = buildListing(landing, locations);
    if (listing.outOfRange) return { notFound: true };
    return { landing, listing, noindex: false, prevUrl: listing.prevUrl, nextUrl: listing.nextUrl };
  }

  if (parts[0] === 'p') {
    if (parts.length !== 2 || !parts[1]) return { notFound: true };
    if (query?.page) return { notFound: true };
    const id = parts[1];
    const loc = visibleLocations(locations).find((row) => row.id === id);
    if (!loc) return { notFound: true };
    const landing = { loc: id, cat: '', area: '', sub: '', page: 1 };
    if (shouldRedirectAlias(path, landing)) return { redirect: withKeep(canonicalPath(landing)) };
    return { landing, listing: null, noindex: false, prevUrl: '', nextUrl: '' };
  }

  if (parts[0] === 'kyiv' || parts[0] === 'kiev') {
    const classified = classifyKyivParts(parts, catalog);
    if (classified.notFound) return { notFound: true };
    if (pageInfo.invalid) return { notFound: true };
    const landing = { ...classified.landing, page: pageInfo.page || 1 };
    const bareKyiv = path === '/kyiv' || path === '/kiev';
    if (bareKyiv || shouldRedirectLegacy(path, query) || shouldRedirectAlias(path, landing) || String(query?.page || '') === '1') {
      const target = bareKyiv && !landing.cat && !landing.area && !landing.sub ? '/' : canonicalPath(landing);
      return { redirect: withKeep(target) };
    }
    const listing = buildListing(landing, locations);
    if (listing.outOfRange) return { notFound: true };
    return {
      landing,
      listing,
      noindex: listing.noindex,
      prevUrl: listing.prevUrl,
      nextUrl: listing.nextUrl,
    };
  }

  return { notFound: true };
}

/** Old /kotsyubynske slugs that must 301 even when the catalog has not loaded. */
const KOTSYUBYNSKE_STATIC_REDIRECTS = {
  krasa: '/kyiv/kotsiubynske/beauty',
  beauty: '/kyiv/kotsiubynske/beauty',
  manikiur: '/kyiv/kotsiubynske/beauty',
  barbershop: '/kyiv/kotsiubynske/beauty',
  'salon-krasy': '/kyiv/kotsiubynske/beauty',
  avtoservis: '/kyiv/kotsiubynske/auto',
  auto: '/kyiv/kotsiubynske/auto',
  sto: '/kyiv/kotsiubynske/auto',
  shynomontazh: '/kyiv/kotsiubynske/auto/tyres',
  shinmontazh: '/kyiv/kotsiubynske/auto/tyres',
  remont: '/kyiv/kotsiubynske/repair',
  repair: '/kyiv/kotsiubynske/repair',
  'remont-tehniky': '/kyiv/kotsiubynske/repair',
  tvaryny: '/kyiv/kotsiubynske/pets',
  pets: '/kyiv/kotsiubynske/pets',
  dim: '/kyiv/kotsiubynske/home',
  home: '/kyiv/kotsiubynske/home',
  santekhnik: '/kyiv/kotsiubynske/home/plumber',
  santehnik: '/kyiv/kotsiubynske/home/plumber',
  elektryk: '/kyiv/kotsiubynske/home/electrician',
  elektrik: '/kyiv/kotsiubynske/home/electrician',
  'majster-dodomu': '/kyiv/kotsiubynske/home/handyman',
  'cholovik-na-godynu': '/kyiv/kotsiubynske/home/handyman',
  navchannia: '/kyiv/kotsiubynske/education',
  education: '/kyiv/kotsiubynske/education',
  sport: '/kyiv/kotsiubynske/sport',
  orenda: '/kyiv/kotsiubynske/rental',
  rental: '/kyiv/kotsiubynske/rental',
  medytsyna: '/kyiv/kotsiubynske/medical',
  medical: '/kyiv/kotsiubynske/medical',
  yizha: '/kyiv/kotsiubynske/food',
  food: '/kyiv/kotsiubynske/food',
  mebli: '/kyiv/kotsiubynske/furniture',
  furniture: '/kyiv/kotsiubynske/furniture',
};

function kotsyubynskeToKyivPath(catalog, rawSlug) {
  const slug = String(rawSlug || '')
    .toLowerCase()
    .trim()
    .replace(/\/+$/, '');
  if (!slug) return '/kyiv/kotsiubynske';
  if (KOTSYUBYNSKE_STATIC_REDIRECTS[slug]) return KOTSYUBYNSKE_STATIC_REDIRECTS[slug];
  if (!catalog) return '';
  const alias = resolvePathAlias(slug);
  const cats = catalogKeysFrom(catalog);
  if (alias && cats.has(alias.cat)) {
    if (alias.sub && catalog?.[alias.cat]?.subcats?.[alias.sub]) {
      return canonicalPath({ area: 'kotsiubynske', cat: alias.cat, sub: alias.sub });
    }
    if (!alias.sub) return canonicalPath({ area: 'kotsiubynske', cat: alias.cat });
  }
  const resolved = resolveKotsyubynskeSlug(catalog, slug);
  if (!resolved) return '';
  if (resolved.page) {
    return canonicalPath({
      area: 'kotsiubynske',
      cat: resolved.page.cat,
      sub: resolved.page.sub || '',
    });
  }
  if (resolved.redirect) {
    const next = String(resolved.redirect).split('/').filter(Boolean).pop();
    if (next && next !== slug) return kotsyubynskeToKyivPath(catalog, next);
  }
  return '';
}

function renderNotFoundPage() {
  const links = [
    ['/', 'Карта майстрів'],
    ['/kyiv/home', 'Дім і ремонт'],
    ['/kyiv/home/plumber', 'Сантехнік'],
    ['/kyiv/home/electrician', 'Електрик'],
    ['/kyiv/auto', 'Автосервіс'],
    ['/kyiv/auto/tyres', 'Шиномонтаж'],
    ['/kyiv/beauty', 'Краса'],
    ['/kyiv/kotsiubynske', 'Коцюбинське'],
    ['/register.html?role=provider', 'Додати свій бізнес'],
  ];
  const list = links
    .map(([href, label]) => `<li><a href="${escapeHtmlAttr(href)}">${escapeHtml(label)}</a></li>`)
    .join('');
  return renderLocalPageDocument({
    title: 'Сторінку не знайдено | Mapfix',
    description: 'Такої сторінки на Mapfix немає. Поверніться на карту майстрів у Києві.',
    noindex: true,
    omitCanonical: true,
    footerHtml: '<footer class="page-foot"><a href="/">На карту</a></footer>',
    body: `<h1>Сторінку не знайдено</h1>
<p class="lead">Такої адреси на Mapfix немає. Оберіть категорію або поверніться на карту.</p>
<ul class="cats">${list}</ul>
<div class="actions"><a class="btn btn-primary" href="/">На карту майстрів</a></div>`,
  });
}

function locationLastmod(loc) {
  return validSitemapDate(loc?.lastmod || loc?.updatedAt || loc?.claimedAt || loc?.createdAt);
}

function listingLastmod(list) {
  let best = '';
  for (const loc of list) {
    const day = locationLastmod(loc);
    if (day && day > best) best = day;
  }
  return best;
}

function sitemapXml({ categories = [], subcats = [], locations = [], areas = [], extraPaths = [] } = {}) {
  const base = siteBaseUrl();
  const urls = [];
  const areaKeys = areas.length ? areas : SITEMAP_AREAS;
  const seen = new Set();
  const publicLocs = sortByTitle(visibleLocations(locations));
  const catKeys = categories.map((cat) => cat && cat.key).filter(Boolean);
  const extraSubs = subcats.filter(
    (row) =>
      row &&
      row.cat &&
      row.sub &&
      catKeys.includes(row.cat) &&
      !PRIORITY_SUBS.some((p) => p.cat === row.cat && p.sub === row.sub)
  );

  function pushUrl(path, changefreq, priority, lastmod) {
    const loc = `${base}${path}`;
    if (seen.has(loc)) return;
    seen.add(loc);
    const row = { loc, changefreq, priority };
    const day = validSitemapDate(lastmod);
    if (day) row.lastmod = day;
    urls.push(row);
  }

  function pushListing(landing, priority) {
    if (!isIndexableListing(landing, publicLocs)) return;
    const list = sortByTitle(publicLocs.filter((loc) => locationMatchesListing(loc, landing)));
    const canonical = listingPath({ ...landing, page: 1 });
    pushUrl(canonical, 'weekly', priority, listingLastmod(list));
    // Pagination stays on the site for people. Sitemap lists only the canonical listing URL.
  }

  pushListing({ loc: '', cat: '', area: '', sub: '' }, '1.0');
  pushUrl('/register.html', 'monthly', '0.5');
  for (const key of catKeys) pushListing({ cat: key, area: '', sub: '' }, '0.9');
  for (const row of PRIORITY_SUBS) {
    if (catKeys.includes(row.cat)) pushListing({ cat: row.cat, sub: row.sub, area: '' }, '0.85');
  }
  // Other catalog services (for example gas appliances): only once the city page has cards.
  for (const row of extraSubs) pushListing({ cat: row.cat, sub: row.sub, area: '' }, '0.75');
  for (const area of areaKeys) {
    pushListing({ area, cat: '', sub: '' }, '0.8');
    for (const key of catKeys) pushListing({ area, cat: key, sub: '' }, '0.7');
    for (const row of PRIORITY_SUBS) {
      if (!catKeys.includes(row.cat)) continue;
      // Repair services with real prices on cards (phones, computers, appliances) lead the district pages.
      pushListing({ area, cat: row.cat, sub: row.sub }, row.cat === 'repair' && PRICE_TOPICS[`${row.cat}/${row.sub}`] ? '0.75' : '0.65');
    }
    // Every other catalog service that already has a live, indexable district page.
    for (const row of extraSubs) pushListing({ area, cat: row.cat, sub: row.sub }, '0.6');
  }
  for (const extra of extraPaths) {
    const path = String(extra || '');
    if (!path.startsWith('/')) continue;
    const priority = path.split('/').filter(Boolean).length > 1 ? '0.7' : '0.8';
    pushUrl(path, 'weekly', priority);
  }
  for (const loc of publicLocs) {
    if (!loc.id) continue;
    pushUrl(canonicalPath({ loc: loc.id }), 'weekly', '0.6', locationLastmod(loc));
  }

  const body = urls
    .map((u) => {
      const lastmod = u.lastmod ? `\n    <lastmod>${xmlEscape(u.lastmod)}</lastmod>` : '';
      return `  <url>
    <loc>${xmlEscape(u.loc)}</loc>${lastmod}
    <changefreq>${u.changefreq}</changefreq>
    <priority>${u.priority}</priority>
  </url>`;
    })
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${body}
</urlset>
`;
}

module.exports = {
  siteBaseUrl,
  stripHeadingDecor,
  clipMeta,
  DEFAULT_SEO,
  SEO_AREAS,
  SITEMAP_AREAS,
  KNOWN_CATS,
  PATH_ALIASES,
  PRIORITY_SUBS,
  MIN_AREA_LISTING,
  areaServiceContent,
  __naturalFaqRows: naturalFaqRows,
  schemaBusinessType,
  parseLanding,
  canonicalPath,
  canonicalUrl,
  keepTrackingQuery,
  shouldRedirectLegacy,
  shouldRedirectAlias,
  seoForHome,
  seoForCategory,
  seoForLocation,
  isImportTemplateText,
  publicCardText,
  publicCardTextWithCredit,
  buildSeo,
  jsonLdGraph,
  crawlerHtml,
  visibleSeoHtml,
  seoAboutModel,
  landingBootScript,
  injectSeoIntoHtml,
  robotsTxt,
  sitemapXml,
  legacyHostRedirectUrl,
  apexHostRedirectUrl,
  isPublicTestLocation,
  isHiddenPlaceholderLocation,
  DEMO_LOCATION_IDS,
  AREA_RADIUS_KM,
  LISTING_PAGE_SIZE,
  locationInArea,
  primaryDistrict,
  buildListing,
  resolveSeoRequest,
  kotsyubynskeToKyivPath,
  KOTSYUBYNSKE_STATIC_REDIRECTS,
  renderNotFoundPage,
  mapfixReviews,
  KOTSYUBYNSKE,
  kotsyubynskeSitemapPaths,
  renderKotsyubynskeHub,
  renderKotsyubynskeCategory,
  renderKotsyubynskeNotFound,
  resolveKotsyubynskeSlug,
  DISCREET_SUBS,
  DISCREET_SERVICE_NAMES,
  isDiscreetSub,
  isDiscreetServiceName,
  isDiscreetCatalogItem,
  locationIsDiscreet,
  discreetServiceLabel,
  cardServiceLabel,
  retiredPathRedirect,
  metroPathRedirect,
  RETIRED_PATH_REDIRECTS,
  hasAwkwardCardTitle,
  tidyCardTitle,
  ukrainianCardTitle,
  ukrainianCardDescription,
  cardNearbyCtaHtml,
  cardClaimRegisterHref,
};

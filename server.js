const express = require('express');
const cookieParser = require('cookie-parser');
const bcrypt = require('bcryptjs');
const path = require('path');
const fs = require('fs');
const fsPromises = require('fs').promises;
const crypto = require('crypto');
const { validateCatalogHierarchy } = require('./catalog-data.js');
const { formatStoredPrice } = require('./price-label.js');
const {
  parseVoiceSearch,
  suggestCatalogForPlace,
  classifyPlacesForImport,
  countSearchMatches,
  relaxUnpricedService,
} = require('./search-ai.js');
const taxonomy = require('./service-taxonomy.js');
const mapCells = require('./map-cells.js');
const {
  parseTelegramAdsPayload,
  buildTelegramImportCandidates,
  sanitizeTelegramLocationsForWrite,
  listGroupAdsInbox,
  clearGroupAdsInbox,
} = require('./telegram-ads-import.js');
const { attachAuth, setAuthCookie, clearAuthCookie } = require('./auth-jwt.js');
const { resolveProjectRoot, resolvePublicDir } = require('./paths.js');
const {
  injectSeoIntoHtml,
  visibleSeoHtml,
  robotsTxt,
  sitemapXml,
  legacyHostRedirectUrl,
  apexHostRedirectUrl,
  parseLanding,
  canonicalPath,
  keepTrackingQuery,
  buildSeo,
  jsonLdGraph,
  isImportTemplateText,
  publicCardText,
  publicCardTextWithCredit,
  crawlerHtml,
  landingBootScript,
  isPublicTestLocation,
  kotsyubynskeToKyivPath,
  renderNotFoundPage,
  resolveSeoRequest,
  metroPathRedirect,
} = require('./seo.js');
const {
  supabaseClient,
  USERS_TABLE,
  mapUserRow,
  toUserRow,
} = require('./supabaseClient.js');
const {
  isTelegramConfigured,
  mountTelegramWebhook,
  startTelegramBotRuntime,
  getTelegramStatus,
  sendOtpToTelegram,
} = require('./telegram-bot.js');
const {
  createTelegramLinkToken,
  getTelegramBotLink,
  getTelegramIdForPhone,
  normalizePhone,
  updateUserPhone,
} = require('./telegram-auth.js');
const { createAuthRouter } = require('./routes/auth.js');
const otpAuth = require('./otp-auth.js');
let oauthPublicConfig = () => ({
  googleClientId: '',
  appleClientId: '',
  googleEnabled: false,
  appleEnabled: false,
});
let signInWithGoogle = async () => ({ ok: false, error: 'google_not_configured' });
let signInWithApple = async () => ({ ok: false, error: 'apple_not_configured' });
try {
  const oauth = require('./oauth-auth.js');
  oauthPublicConfig = oauth.oauthPublicConfig;
  signInWithGoogle = oauth.signInWithGoogle;
  signInWithApple = oauth.signInWithApple;
} catch (oauthLoadErr) {
  console.error('[oauth] module unavailable:', oauthLoadErr.message);
}
const {
  fetchOsmPlaces,
  fetchGooglePlaces,
  searchGooglePlacesText,
  fetchGooglePlaceDetails,
  googlePlaceToLocation,
  importPlaceFromGoogleMapsUrl,
  importExcelRowsToLocations,
  mergeLocations,
  CITY_PRESETS,
  CATEGORY_OSM_FILTERS,
  resolveCity,
  reverseGeocodeLatLng,
  parseCsv,
  csvRowToLocation,
  PROVIDER_IMPORT_TEMPLATE_CSV,
  buildCityImportCandidates,
  buildRegionImportCandidates,
  geocodeCityUkraine,
  pricesFromCatalogServices,
  locationNeedsGoogleReviews,
  enrichLocationGoogleReviews,
} = require('./places-import.js');
const { screenLocation, screeningSummary, CONTENT_CODES } = require('./location-screening.js');
const { mountPlacesV2Admin } = require('./routes/places-v2-admin.js');
const {
  fetchLocationsFromSupabase,
  fetchMapLocationsFromSupabase,
  fetchLocationById,
  syncAllLocationsToSupabase,
  upsertLocationsToSupabase,
  incrementLocationViews,
  deleteLocationsFromSupabase,
} = require('./locations-store.js');
const {
  fetchCatalogFromSupabase,
  upsertCatalogToSupabase,
  pruneStaleEmptyCategories,
  mergeCatalog,
} = require('./catalog-store.js');
const {
  fetchProviderProfilesMap,
  upsertProviderProfile,
} = require('./provider-profiles-store.js');
const {
  categoryClickKey,
  subcategoryClickKey,
  serviceClickKey,
  locationClickKey,
  LOCATION_CLICK_TYPES,
  LOCATION_CLICK_LABELS,
  LOCATION_CLICK_ICONS,
  locationClickStatsFromMap,
  fetchCatalogClicksMap,
  incrementCatalogClick,
} = require('./catalog-clicks-store.js');
const {
  MAX_PHOTOS,
  normalizePhotos,
  uploadLocationPhoto,
  deleteLocationPhotoFile,
} = require('./location-photos.js');
const billing = require('./billing.js');
const analytics = require('./analytics.js');
const analyticsRollups = require('./analytics-rollups.js');
const analyticsEvents = require('./analytics-events.js');
const claimInvite = require('./claim-invite.js');
const { cardCompleteness } = require('./card-completeness.js');
const contactMetrics = require('./contact-metrics.js');
const claimRequests = require('./claim-requests.js');
const { decideClaimAction, assessPhoneShare, phoneShareNote } = require('./claim-flow.js');
const claimTelegram = require('./claim-telegram.js');
const claimTelegramApply = require('./claim-telegram-apply.js');

const inviteStats = claimInvite.createInviteStats({
  countLocationEvents: (locationId) => analyticsEvents.countLocationEvents(locationId),
});

const LOGIN_RE = /^[a-z0-9._-]{3,32}$/;

const GEMINI_API_KEY = process.env.GEMINI_API_KEY || '';
const IS_VERCEL = !!process.env.VERCEL;

const { securityHeaders } = require('./security-headers');
const { sanitizeApiBody } = require('./request-guard');
const { clientError, logError } = require('./http-errors');

const app = express();
app.use(securityHeaders);
if (IS_VERCEL) app.set('trust proxy', 1);
app.use((req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();
  const legacy = legacyHostRedirectUrl(req.hostname, req.originalUrl);
  if (legacy) {
    res.redirect(301, legacy);
    return;
  }
  const apex = apexHostRedirectUrl(req.hostname, req.originalUrl);
  if (!apex) return next();
  res.redirect(301, apex);
});
const PORT = process.env.PORT || 3000;
const ROOT = resolveProjectRoot();
const PUBLIC_DIR = resolvePublicDir(ROOT);
if (IS_VERCEL) {
  console.log('[vercel] ROOT:', ROOT, 'PUBLIC_DIR:', PUBLIC_DIR);
  console.log('[vercel] login.html exists:', fs.existsSync(path.join(PUBLIC_DIR, 'login.html')));
}
const DATA_FILE = path.join(ROOT, 'data.json');
const { createRateLimiter } = require('./rate-limit.js');
const {
  readOrders,
  writeOrders,
  readFavorites,
  writeFavorites,
} = require('./kv-store.js');
const supportTickets = require('./support-tickets.js');
const reportsMod = require('./reports.js');
const { insertLocationReview, backfillRelationalTables } = require('./relational-store.js');
const opsMonitor = require('./ops-monitor.js');
const {
  notifyNewOrder,
  notifyOrderStatus,
} = require('./notifications.js');
const supportRateLimit = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 20 });

function resolveJwtSecret() {
  const secret = String(process.env.JWT_SECRET || process.env.SESSION_SECRET || '').trim();
  const isProd = IS_VERCEL || process.env.NODE_ENV === 'production';
  if (isProd) {
    if (!secret || secret === 'mapfix-dev-secret-change-in-production') {
      throw new Error(
        'JWT_SECRET must be set to a strong random value in production (Vercel Environment Variables)'
      );
    }
    return secret;
  }
  return secret || 'mapfix-dev-secret-change-in-production';
}

const JWT_SECRET = resolveJwtSecret();
const BCRYPT_ROUNDS = 10;
const VALID_ROLES = ['client', 'provider'];
const ADMIN_PANEL_ROLES = ['provider', 'admin'];
const ALL_KNOWN_ROLES = ['client', 'provider', 'admin'];
const ORDER_STATUSES = ['Очікує', 'В роботі', 'Виконано'];
const authRateLimit = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 40 });
const claimRateLimit = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 12 });
const searchRateLimit = createRateLimiter({ windowMs: 60 * 1000, max: 20 });
const analyticsRateLimit = createRateLimiter({ windowMs: 60 * 1000, max: 90 });
const { scraperGuard, analyticsBotGuard } = require('./bot-guard.js');

app.use(analyticsBotGuard);
app.use(express.json({ limit: '7mb' }));
app.use(sanitizeApiBody);
app.use(cookieParser());
app.use(attachAuth(JWT_SECRET));
app.use(scraperGuard);

// Always mount webhook routes (health GET + POST). Delivery mode starts later.
mountTelegramWebhook(app);
if (isTelegramConfigured()) {
  console.log('[telegram] Routes ready: GET/POST /api/telegram/webhook');
}
function makeKey(name, existingKeys) {
  let base = String(name)
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '_')
    .replace(/[^a-z0-9а-яіїєґ_]/gi, '')
    .slice(0, 50);
  if (!base) base = 'key_' + Date.now().toString(36);
  let key = base;
  let n = 1;
  while (existingKeys.includes(key)) key = `${base}_${n++}`;
  return key;
}

function firstEmoji(text) {
  const m = String(text).match(/^[\p{Extended_Pictographic}\p{Emoji_Presentation}]/u);
  return m ? m[0] : '📍';
}

const PRICE_ON_REQUEST = 'за домовленістю';

function isValidPrice(price) {
  // Must contain at least one digit (allows "650", "650 грн", "від 500 грн").
  return /\d/.test(String(price || '').trim());
}

/** Store prices as "1 200 грн" (no kopeks). Ranges stay "від 400 до 700 грн". */
function formatPrice(price) {
  if (!isValidPrice(price)) {
    throw new Error('INVALID_PRICE');
  }
  return formatStoredPrice(price);
}

function normalizePricesMap(prices) {
  if (!prices || typeof prices !== 'object' || Array.isArray(prices)) return {};
  const out = {};
  for (const [rawName, rawPrice] of Object.entries(prices)) {
    const name = String(rawName || '').trim();
    const price = rawPrice == null ? '' : String(rawPrice).trim();
    if (!name) continue;
    if (!isValidPrice(price)) {
      // Ticked service without a numeric price: keep it as "за домовленістю"
      // (free-text labels like "безкоштовно" are kept as-is).
      out[name] = /безкошт|безплат/i.test(price) ? price.slice(0, 80) : PRICE_ON_REQUEST;
      continue;
    }
    try {
      out[name] = formatPrice(price);
    } catch {
      /* skip invalid */
    }
  }
  return out;
}

function catalogWriteError(writeResult) {
  if (writeResult?.catalogOk || writeResult?.localOk) return null;
  if (writeResult?.catalogMissing) {
    return 'Виконайте міграцію 007_catalog_snapshots.sql у Supabase (таблиця catalog_snapshots)';
  }
  return 'Не вдалося зберегти каталог. Перевірте Supabase або права запису';
}

function getSessionUser(req) {
  return req.authUser || null;
}

function setSessionUser(res, user) {
  setAuthCookie(res, user, JWT_SECRET);
}

function canAccessAdmin(req) {
  const user = getSessionUser(req);
  return user && ADMIN_PANEL_ROLES.includes(user.role);
}

function rejectClientFromPanel(req, res, next) {
  const user = getSessionUser(req);
  if (user?.role === 'client') {
    return res.status(403).json({ error: 'Клієнти не мають доступу до панелі провайдера' });
  }
  next();
}

function requireAuth(req, res, next) {
  if (!getSessionUser(req)) {
    return res.status(401).json({ error: 'Потрібен вхід у систему' });
  }
  next();
}

function requireAdmin(req, res, next) {
  const user = getSessionUser(req);
  if (!user || user.role !== 'admin') {
    return res.status(403).json({ error: 'Доступ лише для суперадміна' });
  }
  next();
}

function requireProvider(req, res, next) {
  const user = getSessionUser(req);
  if (!user || user.role !== 'provider') {
    return res.status(403).json({ error: 'Доступ лише для провайдера' });
  }
  next();
}

function requireProviderOrAdmin(req, res, next) {
  const user = getSessionUser(req);
  if (!user || (user.role !== 'provider' && user.role !== 'admin')) {
    return res.status(403).json({ error: 'Доступ лише для провайдера або адміна' });
  }
  next();
}

function canManageLocation(loc, user) {
  if (!loc || !user) return false;
  if (user.role === 'admin') return true;
  return loc.providerId === user.id;
}

function requireClient(req, res, next) {
  const user = getSessionUser(req);
  if (!user || user.role !== 'client') {
    return res.status(403).json({ error: 'Доступ лише для клієнта' });
  }
  next();
}

function makeServiceId(locationId, serviceName) {
  return `${locationId}::${serviceName}`;
}

function enrichOrder(order, data, users) {
  const loc = findLocation(data, order.locationId);
  const client = users.find((u) => u.id === order.clientId);
  const provider = order.providerId
    ? users.find((u) => u.id === order.providerId)
    : null;
  return {
    ...order,
    locationTitle: loc?.title || '—',
    locationAddress: loc?.address || '',
    clientLogin: client?.login || '—',
    providerLogin: provider?.login || '—',
    companyName: order.providerId
      ? data.providerProfiles[order.providerId]?.companyName
      : null,
  };
}

function normalizeServiceCategories(input, masterCatalog) {
  if (!Array.isArray(input)) return [];
  const validKeys = new Set(Object.keys(masterCatalog || {}));
  return [
    ...new Set(
      input.map((key) => String(key).trim()).filter((key) => validKeys.has(key))
    ),
  ];
}

function normalizeServiceSubcategories(input, masterCatalog) {
  if (!Array.isArray(input)) return [];
  const result = [];
  for (const raw of input) {
    const category = String(raw?.category || '').trim();
    const subcategory = String(raw?.subcategory || '').trim();
    const cat = masterCatalog?.[category];
    const sub = cat?.subcats?.[subcategory];
    if (!sub) continue;
    const validNames = new Set((sub.items || []).map((item) => item.name));
    const wholeSub =
      raw.wholeSubcategory === true ||
      raw.allServices === true ||
      raw.selectAll === true;
    let services = [];
    if (wholeSub) {
      services = [...validNames];
    } else if (Array.isArray(raw.services)) {
      services = [
        ...new Set(
          raw.services
            .map((name) => String(name).trim())
            .filter((name) => validNames.has(name))
        ),
      ];
    }
    if (services.length) {
      result.push({ category, subcategory, services });
    }
  }
  return result;
}

function normalizeCustomSubcategories(input, masterCatalog) {
  if (!Array.isArray(input)) return [];
  const validCats = new Set(Object.keys(masterCatalog || {}));
  const result = [];
  for (const raw of input) {
    const category = String(raw?.category || '').trim();
    const name = String(raw?.name || raw?.subcategoryName || '').trim();
    if (!validCats.has(category) || name.length < 2) continue;
    const services = Array.isArray(raw.services)
      ? [
          ...new Set(
            raw.services.map((s) => String(s).trim()).filter(Boolean)
          ),
        ]
      : [];
    result.push({ category, name, services });
  }
  return result;
}

function mergeProviderServiceCategories(categories, subcategorySelections, customSubcategories) {
  const merged = new Set(categories);
  subcategorySelections.forEach((entry) => merged.add(entry.category));
  (customSubcategories || []).forEach((entry) => merged.add(entry.category));
  return [...merged];
}

function isLocationTrashed(loc) {
  return Boolean(loc && loc.deletedAt);
}

function isImportedLocation(loc) {
  if (!loc) return false;
  if (loc.importSource) return true;
  if (String(loc.id || '').startsWith('loc-imp-')) return true;
  return false;
}

/** Merge options for admin bulk imports: screening block/review stay off the map unless an admin pushes review items. */
function adminMergeOptions(req) {
  return { screening: 'strict', allowReview: Boolean(req.body?.allowScreeningReview) };
}

/** Screening verdict (skipped or flagged) for one id after mergeLocations. */
function screeningFromMerge(merged, id) {
  const skipped = (merged.skipped || []).find((x) => x.id === id && x.screening);
  if (skipped) return skipped.screening;
  const flagged = (merged.flagged || []).find((x) => x.id === id);
  return flagged ? flagged.screening : null;
}

/** Points that screening kept off the map must not be re-sent to the database. */
function withoutScreened(list, skipped) {
  const blocked = new Set(
    (skipped || []).filter((x) => String(x.reason).startsWith('screening')).map((x) => x.id)
  );
  return list.filter((l) => !blocked.has(l.id));
}

/** Human message when mergeLocations skipped a single point. */
function skippedPointMessage(skipped) {
  const hit = (skipped || [])[0];
  if (hit?.reason === 'screening_block') {
    return 'Точку не додано: не пройшла перевірку (заборонена тематика, тест, дубль або закритий заклад)';
  }
  if (hit?.reason === 'screening_review') {
    return 'Точку не додано автоматично: потрібна ручна перевірка (див. skipped[].screening)';
  }
  return 'Схожа точка вже є на карті';
}

function activeLocations(list) {
  return (list || []).filter((l) => !isLocationTrashed(l));
}

/** Test fixtures stay in the database and admin; they are hidden from the public map, lists, and sitemap. */
function publicLocations(list) {
  return activeLocations(list).filter((loc) => !isPublicTestLocation(loc));
}

function trashedLocations(list) {
  return (list || []).filter((l) => isLocationTrashed(l));
}

function locationMatchesBulkFilter(loc, filter = {}) {
  if (!loc) return false;
  if (filter.onlyImported && !isImportedLocation(loc)) return false;
  if (filter.onlyActive && isLocationTrashed(loc)) return false;
  if (filter.onlyTrashed && !isLocationTrashed(loc)) return false;
  if (filter.cat && loc.cat !== filter.cat) return false;
  if (filter.subcategory) {
    const subs = Array.isArray(loc.subcats) ? loc.subcats : [];
    if (!subs.includes(filter.subcategory)) return false;
  }
  if (Array.isArray(filter.ids) && filter.ids.length) {
    if (!filter.ids.includes(loc.id)) return false;
  }
  return true;
}

function ensureDataShape(data) {
  if (!data.providerProfiles) data.providerProfiles = {};
  if (!data.mockLocations) data.mockLocations = [];
  if (!data.masterCatalog) data.masterCatalog = {};
  data.mockLocations.forEach((loc) => {
    if (loc.providerId === undefined) loc.providerId = null;
    if (!Array.isArray(loc.subcats)) loc.subcats = loc.subcats ? [].concat(loc.subcats) : [];
    if (!Array.isArray(loc.photos)) loc.photos = [];
  });
  Object.values(data.providerProfiles).forEach((profile) => {
    if (!Array.isArray(profile.serviceCategories)) profile.serviceCategories = [];
    if (!Array.isArray(profile.serviceSubcategories)) profile.serviceSubcategories = [];
    if (!Array.isArray(profile.customSubcategories)) profile.customSubcategories = [];
  });
  return data;
}

/** One catalog copy for the whole region. Default 12 minutes. */
const READ_DATA_CACHE_TTL_MS = Math.max(
  0,
  Number(process.env.READ_DATA_CACHE_TTL_MS || 12 * 60 * 1000)
);
const {
  getPublicSnapshot,
  setPublicSnapshot,
  getLastGoodSnapshot,
  setLastGoodSnapshot,
  dropPublicSnapshot,
  getCardSnapshot,
  setCardSnapshot,
  dropCardSnapshots,
} = require('./data-snapshot-cache.js');
const egressBudget = require('./egress-budget.js');
let readDataCache = { at: 0, value: null, inflight: null };
let publicDataCache = { at: 0, value: null, inflight: null };
const locationDetailCache = new Map();

function invalidateReadDataCache() {
  readDataCache = { at: 0, value: null, inflight: null };
  publicDataCache = { at: 0, value: null, inflight: null };
  locationDetailCache.clear();
  dropPublicSnapshot().catch(() => {});
  dropCardSnapshots().catch(() => {});
}

async function readDataUncached() {
  const raw = await fsPromises.readFile(DATA_FILE, 'utf8');
  const data = ensureDataShape(JSON.parse(raw));
  const fileCatalog = data.masterCatalog;

  // Prefer Supabase when tables are populated (Vercel-safe persistence).
  // Fetch in parallel — sequential round-trips were ~0.5–1.5s of /api/data TTFB.
  const [remoteLocs, remoteCat, remoteProfiles] = await Promise.all([
    fetchLocationsFromSupabase().catch((err) => {
      console.warn('[readData] Supabase locations skip:', err.message);
      return { ok: false, locations: [] };
    }),
    fetchCatalogFromSupabase().catch((err) => {
      console.warn('[readData] Supabase catalog skip:', err.message);
      return { ok: false, catalog: null };
    }),
    fetchProviderProfilesMap().catch((err) => {
      console.warn('[readData] Supabase provider profiles skip:', err.message);
      return { ok: false, profiles: null };
    }),
  ]);

  if (remoteLocs.ok && remoteLocs.locations.length > 0) {
    data.mockLocations = remoteLocs.locations;
  }

  if (remoteCat.ok && remoteCat.catalog) {
    data.masterCatalog = mergeCatalog(fileCatalog, remoteCat.catalog);
  }

  pruneStaleEmptyCategories(data.masterCatalog);

  if (remoteProfiles.ok && remoteProfiles.profiles) {
    data.providerProfiles = {
      ...data.providerProfiles,
      ...remoteProfiles.profiles,
    };
  }

  return data;
}

async function readData() {
  const now = Date.now();
  if (
    READ_DATA_CACHE_TTL_MS > 0 &&
    readDataCache.value &&
    now - readDataCache.at < READ_DATA_CACHE_TTL_MS
  ) {
    return readDataCache.value;
  }
  if (readDataCache.inflight) return readDataCache.inflight;

  readDataCache.inflight = readDataUncached()
    .then((data) => {
      readDataCache = {
        at: Date.now(),
        value: data,
        inflight: null,
      };
      return data;
    })
    .catch((err) => {
      readDataCache.inflight = null;
      throw err;
    });

  return readDataCache.inflight;
}

async function readPublicDataUncached() {
  const raw = await fsPromises.readFile(DATA_FILE, 'utf8');
  const data = ensureDataShape(JSON.parse(raw));
  const fileCatalog = data.masterCatalog;
  const [remoteLocs, remoteCat, remoteProfiles] = await Promise.all([
    fetchMapLocationsFromSupabase().catch((err) => {
      console.warn('[readPublicData] Supabase locations skip:', err.message);
      return { ok: false, locations: [] };
    }),
    fetchCatalogFromSupabase().catch((err) => {
      console.warn('[readPublicData] Supabase catalog skip:', err.message);
      return { ok: false, catalog: null };
    }),
    fetchProviderProfilesMap().catch((err) => {
      console.warn('[readPublicData] Supabase provider profiles skip:', err.message);
      return { ok: false, profiles: null };
    }),
  ]);
  if (remoteLocs.ok && remoteLocs.locations.length > 0) {
    data.mockLocations = remoteLocs.locations;
  }
  if (remoteCat.ok && remoteCat.catalog) {
    data.masterCatalog = mergeCatalog(fileCatalog, remoteCat.catalog);
  }
  pruneStaleEmptyCategories(data.masterCatalog);
  if (remoteProfiles.ok && remoteProfiles.profiles) {
    data.providerProfiles = {
      ...data.providerProfiles,
      ...remoteProfiles.profiles,
    };
  }
  data.catalogFromSupabase = Boolean(remoteLocs.ok && remoteLocs.locations.length > 0);
  return data;
}

function publicCatalogPayload(data) {
  if (!data || typeof data !== 'object') return data;
  const copy = { ...data };
  delete copy.catalogFromSupabase;
  return copy;
}

async function rememberPublicCatalog(data) {
  if (!data || !data.catalogFromSupabase) return;
  const payload = publicCatalogPayload(data);
  await setPublicSnapshot(payload, 3600);
  await setLastGoodSnapshot(payload);
}

async function fallbackPublicCatalog() {
  const lastGood = await getLastGoodSnapshot();
  if (lastGood && Array.isArray(lastGood.mockLocations) && lastGood.mockLocations.length) {
    return ensureDataShape(publicCatalogPayload(lastGood));
  }
  const shared = await getPublicSnapshot();
  if (shared && Array.isArray(shared.mockLocations) && shared.catalogFromSupabase !== false && shared.mockLocations.length > 200) {
    return ensureDataShape(publicCatalogPayload(shared));
  }
  return readFileCatalog();
}

async function readFileCatalog() {
  const raw = await fsPromises.readFile(DATA_FILE, 'utf8');
  return ensureDataShape(JSON.parse(raw));
}

async function readPublicData() {
  const now = Date.now();
  if (
    READ_DATA_CACHE_TTL_MS > 0 &&
    publicDataCache.value &&
    now - publicDataCache.at < READ_DATA_CACHE_TTL_MS
  ) {
    return publicDataCache.value;
  }
  if (!(await egressBudget.allowRead())) {
    if (publicDataCache.value && publicDataCache.value.catalogFromSupabase) return publicDataCache.value;
    const data = await fallbackPublicCatalog();
    publicDataCache = { at: Date.now(), value: data, inflight: null };
    return data;
  }
  if (publicDataCache.inflight) return publicDataCache.inflight;

  publicDataCache.inflight = (async () => {
    const shared = await getPublicSnapshot();
    // A failed Supabase read used to cache data.json here. That short copy has ~173
    // public places and must not hide the live catalog after the budget resets.
    if (shared && Array.isArray(shared.mockLocations) && shared.mockLocations.length > 200) {
      const data = ensureDataShape(publicCatalogPayload(shared));
      publicDataCache = { at: Date.now(), value: data, inflight: null };
      return data;
    }
    const data = await readPublicDataUncached();
    if (!data.catalogFromSupabase) {
      const fallback = await fallbackPublicCatalog();
      if (fallback && Array.isArray(fallback.mockLocations) && fallback.mockLocations.length > (data.mockLocations || []).length) {
        publicDataCache = { at: Date.now(), value: fallback, inflight: null };
        return fallback;
      }
    }
    publicDataCache = { at: Date.now(), value: data, inflight: null };
    await rememberPublicCatalog(data);
    return data;
  })().catch((err) => {
    publicDataCache.inflight = null;
    throw err;
  });

  return publicDataCache.inflight;
}

async function readLocationDetail(id) {
  const key = String(id || '').trim();
  if (!key) return null;
  const now = Date.now();
  const hit = locationDetailCache.get(key);
  if (hit && now - hit.at < READ_DATA_CACHE_TTL_MS) return hit.location;
  const shared = await getCardSnapshot(key);
  if (shared && shared.id) {
    locationDetailCache.set(key, { at: now, location: shared });
    return shared;
  }
  if (!(await egressBudget.allowRead())) {
    const data = await readPublicData();
    return (data.mockLocations || []).find((loc) => String(loc.id) === key) || null;
  }
  const result = await fetchLocationById(key);
  if (result.ok && result.location) {
    locationDetailCache.set(key, { at: now, location: result.location });
    await setCardSnapshot(key, result.location, Math.round(READ_DATA_CACHE_TTL_MS / 1000));
    return result.location;
  }
  // Confirmed miss stays a miss. A network error falls back to the catalog
  // snapshot, which still has the file row when Supabase cannot be reached.
  if (result.ok) return null;
  const data = await readPublicData();
  const local = (data.mockLocations || []).find((loc) => String(loc.id) === key) || null;
  if (local) locationDetailCache.set(key, { at: now, location: local });
  return local;
}

async function writeData(data) {
  invalidateReadDataCache();
  const payload = ensureDataShape(data);
  pruneStaleEmptyCategories(payload.masterCatalog);
  console.log('[writeData]', DATA_FILE, 'locations:', payload.mockLocations?.length ?? 0);
  let localOk = false;
  try {
    await fsPromises.writeFile(DATA_FILE, JSON.stringify(payload, null, 2), 'utf8');
    localOk = true;
    console.log('[writeData] OK');
  } catch (err) {
    // On Vercel filesystem is read-only — continue to Supabase sync
    console.warn('[writeData] local file skip:', err.message);
  }

  let catalogOk = false;
  let catalogMissing = false;
  try {
    const catSync = await upsertCatalogToSupabase(payload.masterCatalog);
    catalogOk = Boolean(catSync.ok);
    catalogMissing = Boolean(catSync.missing);
    if (catSync.ok) {
      console.log('[writeData] Supabase catalog synced');
    } else if (catSync.error) {
      console.warn('[writeData] Supabase catalog sync:', catSync.error.message);
    }
  } catch (err) {
    console.warn('[writeData] Supabase catalog error:', err.message);
  }

  try {
    const sync = await syncAllLocationsToSupabase(payload.mockLocations);
    if (sync.ok) {
      console.log('[writeData] Supabase locations synced:', sync.count);
    } else if (sync.error) {
      console.warn('[writeData] Supabase locations sync:', sync.error.message);
    }
  } catch (err) {
    console.warn('[writeData] Supabase locations error:', err.message);
  }

  return { localOk, catalogOk, catalogMissing };
}

async function readUsers() {
  const { data, error } = await supabaseClient.from(USERS_TABLE).select('*');
  if (error) throw new Error(error.message);
  return (data || []).map(mapUserRow).filter(Boolean);
}

async function findUserByLogin(inputLogin) {
  const { data, error } = await supabaseClient
    .from(USERS_TABLE)
    .select('*')
    .eq('login', inputLogin)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return mapUserRow(data);
}

async function getUserProfile(userId, data) {
  return data.providerProfiles[userId] || null;
}

async function toPublicUserWithProfile(user, data) {
  const base = {
    id: user.id,
    login: user.login,
    role: user.role,
    phone: user.phone || null,
    telegramLinked: Boolean(user.telegramId),
  };
  if (user.role === 'provider') {
    const profile = await getUserProfile(user.id, data);
    if (profile) base.companyName = profile.companyName;
  }
  return base;
}

function findLocation(data, id) {
  return data.mockLocations.find((l) => l.id === id);
}

function ownsLocation(loc, userId) {
  return loc && loc.providerId === userId;
}

function phonesMatch(a, b) {
  const na = normalizePhone(a);
  const nb = normalizePhone(b);
  if (!na || !nb) return false;
  return na.replace(/\D/g, '') === nb.replace(/\D/g, '');
}

/** Normalize location/account phone for storage and claim matching. */
function formatLocationPhone(raw) {
  return normalizePhone(raw);
}

function isClaimableLocation(loc) {
  if (!loc || isLocationTrashed(loc)) return false;
  if (loc.providerId) return false;
  const phone = formatLocationPhone(loc.phone);
  return phone.replace(/\D/g, '').length >= 10;
}

async function promoteClientToProvider(user, { companyName, phone } = {}) {
  if (!user || user.role === 'provider' || user.role === 'admin') return user;
  const { error } = await supabaseClient
    .from(USERS_TABLE)
    .update({ role: 'provider' })
    .eq('id', user.id);
  if (error) {
    throw new Error(error.message || 'Не вдалося змінити роль на майстра');
  }
  const profilePhone = formatLocationPhone(phone || user.phone || '');
  try {
    await upsertProviderProfile(user.id, {
      companyName: String(companyName || 'Майстер').trim() || 'Майстер',
      phone: profilePhone,
      serviceCategories: [],
      serviceSubcategories: [],
      customSubcategories: [],
      createdAt: new Date().toISOString(),
    });
  } catch (profileErr) {
    console.warn('[claim] provider profile skip:', profileErr.message);
  }
  return { ...user, role: 'provider', phone: profilePhone || user.phone };
}

async function claimMatchingLocations(userId, phone, { locationId = null, claimAll = true } = {}) {
  const data = await readData();
  const matchPhone = formatLocationPhone(phone);
  if (!matchPhone || matchPhone.replace(/\D/g, '').length < 10) {
    return { ok: false, status: 400, error: 'Вкажіть коректний номер телефону' };
  }
  let pool = activeLocations(data.mockLocations).filter(
    (loc) => isClaimableLocation(loc) && phonesMatch(matchPhone, loc.phone)
  );
  if (locationId) {
    const primary = findLocation(data, locationId);
    if (!primary || isLocationTrashed(primary)) {
      return { ok: false, status: 404, error: 'Локацію не знайдено' };
    }
    if (primary.providerId && primary.providerId !== userId) {
      return { ok: false, status: 409, error: 'Точку вже забрав інший майстер' };
    }
    if (primary.providerId === userId) {
      return { ok: true, claimed: [primary], alreadyOwned: true };
    }
    if (!phonesMatch(matchPhone, primary.phone)) {
      return { ok: false, status: 403, error: 'Номер не збігається з телефоном на картці' };
    }
    pool = claimAll ? pool : pool.filter((loc) => loc.id === locationId);
    if (!pool.some((loc) => loc.id === locationId) && isClaimableLocation(primary)) {
      pool = [primary, ...pool.filter((loc) => loc.id !== locationId)];
    }
  }
  if (!pool.length) {
    return { ok: false, status: 409, error: 'Немає вільних точок з цим телефоном' };
  }
  const now = new Date().toISOString();
  const claimed = [];
  for (const loc of pool) {
    loc.providerId = userId;
    loc.claimedAt = now;
    loc.claimMethod = loc.claimMethod || 'phone';
    claimed.push(loc);
  }
  await persistLocationsPatch(data, claimed);
  return { ok: true, claimed };
}


async function logClaimFunnel(req, type, locationId, user) {
  if (!analyticsEvents.EVENT_TYPES.has(type)) return;
  await analyticsEvents.logEvent(req, {
    type,
    locationId: locationId || null,
    user: user || getSessionUser(req),
    ...attributionArgs(req),
  });
}

async function transferCardToUser(locationId, userId, { claimMethod = 'manual' } = {}) {
  const data = await readData();
  const loc = findLocation(data, locationId);
  if (!loc || isLocationTrashed(loc)) {
    return { ok: false, status: 404, error: 'Локацію не знайдено' };
  }
  if (loc.providerId && loc.providerId !== userId) {
    return { ok: false, status: 409, error: 'Точку вже забрав інший майстер' };
  }
  if (loc.providerId === userId) {
    loc.claimMethod = loc.claimMethod || claimMethod;
    return { ok: true, alreadyOwned: true, location: loc };
  }
  loc.providerId = userId;
  loc.claimedAt = new Date().toISOString();
  loc.claimMethod = claimMethod;
  await persistLocationsPatch(data, [loc]);
  return { ok: true, location: loc };
}

function enrichClaimRequest(request, data, users) {
  if (!request) return null;
  const loc = data ? findLocation(data, request.locationId) : null;
  const account = (users || []).find((u) => u.id === request.userId);
  return {
    ...request,
    locationTitle: loc?.title || request.locationId,
    locationUrl: request.locationId ? `/p/${encodeURIComponent(request.locationId)}` : '',
    locationPhone: loc?.phone || '',
    userLogin: account?.login || '',
    userPhone: request.userPhone || account?.phone || '',
  };
}

async function openClaimReviewRequest(req, { loc, user, userPhone, note }) {
  const created = await claimRequests.createClaimRequest({
    locationId: loc.id,
    userId: user.id,
    userPhone: userPhone || user.phone || '',
    note,
  });
  if (!created.ok) return created;
  if (!created.alreadyPending) {
    const users = await readUsers().catch(() => []);
    opsMonitor
      .notifyAdminClaimRequest({
        request: created.request,
        location: loc,
        userLogin: user.login || users.find((u) => u.id === user.id)?.login,
      })
      .catch((err) => console.warn('[ops] claim request email', err.message));
  }
  return created;
}


function reviewNoteForReason(reason, share, extra) {
  const bits = [];
  if (reason === 'shared_phone') bits.push(phoneShareNote(share));
  if (reason === 'unverified_public_number') {
    bits.push('Введено публічний номер з картки. Телефон в акаунті ще не підтверджено.');
  }
  if (reason === 'account_mismatch') {
    bits.push('Телефон акаунта не збігається з номером на картці.');
  }
  if (reason === 'register') {
    bits.push('Заявку створено після реєстрації. Потрібен дзвінок на номер з картки.');
  }
  if (reason === 'otp_unavailable') {
    bits.push('Код у Telegram надіслати не вдалося.');
  }
  if (extra) bits.push(String(extra).trim());
  return bits.filter(Boolean).join(' ');
}

async function trySendClaimOtp(phone, currentUserId) {
  const otpResult = await otpAuth.requestOtp(phone, JWT_SECRET);
  if (!otpResult.ok) return otpResult;
  if (otpResult.user?.id && currentUserId && otpResult.user.id !== currentUserId) {
    await otpAuth.cancelOtpById(otpResult.otpId);
    return { ok: false, error: 'phone_on_other_account' };
  }
  const sendResult = await sendOtpToTelegram(otpResult.phone || phone, otpResult.code);
  if (!sendResult.ok) {
    await otpAuth.cancelOtpById(otpResult.otpId);
    return { ok: false, error: sendResult.error || 'send_failed' };
  }
  return { ok: true, expiresAt: otpResult.expiresAt, phone: otpResult.phone };
}

async function reviewInsteadOfClaim(req, { loc, user, userPhone, reason, share, extraNote }) {
  await logClaimFunnel(req, 'claim_submitted', loc.id, user);
  const created = await openClaimReviewRequest(req, {
    loc,
    user,
    userPhone,
    note: reviewNoteForReason(reason, share, extraNote),
  });
  if (!created.ok) return { status: created.status || 500, body: { error: created.error } };
  return {
    status: 200,
    body: {
      ok: true,
      pendingReview: true,
      alreadyPending: Boolean(created.alreadyPending),
      reason: reason || null,
      message: claimRequests.pendingReviewMessage(),
      request: created.request,
    },
  };
}

async function handleOwnerClaim(req, { locationId, user, submittedPhone, mode, claimAll = true, note } = {}) {
  const data = await readData();
  const loc = findLocation(data, locationId);
  if (!loc || isLocationTrashed(loc)) {
    return { status: 404, body: { error: 'Локацію не знайдено' } };
  }
  const phoneShare = assessPhoneShare(activeLocations(data.mockLocations), loc.phone, phonesMatch);
  const decided = decideClaimAction({
    location: loc,
    user,
    submittedPhone,
    phonesMatch,
    mode: mode || 'self',
    phoneShare,
  });
  if (decided.action === 'admin') {
    return {
      status: 403,
      body: {
        error: decided.message,
        adminUrl: '/admin?pane=locations&loc=' + encodeURIComponent(locationId),
      },
    };
  }
  if (decided.action === 'taken') {
    return { status: 409, body: { error: decided.message } };
  }
  if (decided.action === 'already_owned') {
    return {
      status: 200,
      body: { ok: true, alreadyOwned: true, claimedCount: 1, locations: [publicClaimPreview(loc)] },
    };
  }
  if (decided.action === 'needs_register') {
    return {
      status: 200,
      body: {
        ok: true,
        needsRegister: true,
        registerUrl: claimRegisterPath(locationId, submittedPhone, { title: loc.title }),
        loginUrl: '/login.html?next=' + encodeURIComponent(claimReturnPath(locationId)),
        message: 'Створіть акаунт майстра. Після цього ми підтвердимо картку дзвінком на номер з картки або кодом у Telegram.',
      },
    };
  }
  if (decided.action === 'mismatch') {
    await logClaimFunnel(req, 'claim_submitted', locationId, user);
    await logClaimStage(req, locationId, 'mismatch');
    return { status: 403, body: { error: decided.message } };
  }
  if (decided.action === 'request_review') {
    return reviewInsteadOfClaim(req, {
      loc,
      user,
      userPhone: decided.phone || user.phone || submittedPhone,
      reason: decided.reason,
      share: decided.share || phoneShare,
      extraNote: note,
    });
  }
  if (decided.action === 'needs_otp') {
    const otp = await trySendClaimOtp(decided.phone, user.id);
    if (otp.ok) {
      await logClaimFunnel(req, 'claim_submitted', locationId, user);
      return {
        status: 200,
        body: {
          ok: true,
          needsOtp: true,
          phone: decided.phone,
          expiresAt: otp.expiresAt,
          message: 'Код надіслано в Telegram. Введіть його, щоб забрати заклад.',
        },
      };
    }
    if (otp.error === 'too_many_requests') {
      return {
        status: 400,
        body: {
          error: 'Зачекайте хвилину перед повторним запитом коду',
          code: 'too_many_requests',
          needsOtp: true,
        },
      };
    }
    return reviewInsteadOfClaim(req, {
      loc,
      user,
      userPhone: decided.phone || user.phone,
      reason: 'otp_unavailable',
      share: phoneShare,
      extraNote: note,
    });
  }
  return { status: 400, body: { error: 'Не вдалося опрацювати запит' } };
}

async function buildClaimFunnelPayload(query, locations) {
  const range = analyticsEvents.parseRange(query || {});
  const types = ['view', ...claimInvite.CLAIM_FUNNEL_TYPES];
  const counted = await analyticsEvents.countEventsByType({
    types,
    from: range.from,
    to: range.to,
  });
  const counts = { ...(counted.counts || {}) };
  if (!counted.available) {
    return {
      available: false,
      missing: Boolean(counted.missing),
      range,
      funnel: claimInvite.funnelFromCounts({
        ...Object.fromEntries(types.map((t) => [t, 0])),
        claimed: locations.filter((l) => l.providerId).length,
        total: locations.length,
      }),
    };
  }
  const unclaimedIds = new Set(locations.filter((l) => !l.providerId).map((l) => String(l.id)));
  const viewOnly = await analyticsEvents.countEventsByType({
    types: ['view'],
    from: range.from,
    to: range.to,
    locationIds: [...unclaimedIds],
  });
  if (viewOnly.available) counts.view = viewOnly.counts.view || 0;
  return {
    available: true,
    range,
    funnel: claimInvite.funnelFromCounts({
      ...counts,
      claimed: locations.filter((l) => l.providerId).length,
      total: locations.length,
    }),
  };
}

function publicClaimPreview(loc) {
  return {
    id: loc.id,
    title: loc.title,
    address: loc.address || '',
    phone: loc.phone || '',
    cat: loc.cat,
    imported: isImportedLocation(loc),
    importSource: loc.importSource || null,
  };
}

function defaultLocation(providerId, body) {
  return {
    id: 'loc-' + crypto.randomUUID().slice(0, 8),
    providerId,
    lat: Number(body.lat) || 50.45,
    lng: Number(body.lng) || 30.52,
    cat: body.cat || 'beauty',
    title: body.title?.trim() || 'Нова точка',
    text: body.text?.trim() || '',
    rating: 0,
    reviewsCount: 0,
    openStatus: body.openStatus === 'closed' ? 'closed' : 'open',
    workingHours: body.workingHours?.trim() || '09:00 - 18:00',
    phone: formatLocationPhone(body.phone),
    address: body.address?.trim() || '',
    schedule: body.schedule || { 'Пн-Пт': '09:00 - 18:00' },
    subcats: Array.isArray(body.subcats) ? body.subcats : [],
    customSubcats:
      body.customSubcats && typeof body.customSubcats === 'object' ? body.customSubcats : {},
    prices: normalizePricesMap(body.prices),
    reviews: [],
    views: 0,
    photos: normalizePhotos(body.photos),
  };
}

/** Persist only changed locations — avoids full catalog/location rewrite hangs on Vercel. */
async function persistLocationsPatch(data, changedLocs) {
  invalidateReadDataCache();
  const payload = ensureDataShape(data);
  try {
    await fsPromises.writeFile(DATA_FILE, JSON.stringify(payload, null, 2), 'utf8');
  } catch (err) {
    console.warn('[persistLocationsPatch] local skip:', err.message);
  }
  if (Array.isArray(changedLocs) && changedLocs.length) {
    const sync = await upsertLocationsToSupabase(changedLocs);
    if (!sync.ok) {
      console.warn('[persistLocationsPatch] supabase:', sync.error?.message || sync.error);
      return { ok: false, error: sync.error };
    }
  }
  return { ok: true };
}

function sendHtmlNotFound(res) {
  res.set('Cache-Control', 'no-store');
  res.set('X-Robots-Tag', 'noindex, follow');
  res.status(404).type('html; charset=utf-8').send(renderNotFoundPage());
}

const SEO_PAGE_CACHE = 'public, s-maxage=720, stale-while-revalidate=86400, max-age=0';
const PUBLIC_JSON_CACHE = 'public, s-maxage=720, stale-while-revalidate=86400, max-age=0';

let indexHtmlCache = null;
async function readIndexHtmlTemplate() {
  const shouldCache = Boolean(process.env.VERCEL || process.env.NODE_ENV === 'production');
  if (shouldCache && indexHtmlCache) return indexHtmlCache;
  const html = await fsPromises.readFile(path.resolve(PUBLIC_DIR, 'index.html'), 'utf8');
  if (shouldCache) indexHtmlCache = html;
  return html;
}

function sendPublicPage(res, filename) {
  const filePath = path.resolve(PUBLIC_DIR, filename);
  res.set('Cache-Control', 'no-store');
  if (
    filename === 'login.html' ||
    filename === 'forgot-password.html' ||
    filename === 'reset-password.html' ||
    filename === 'link-telegram.html' ||
    filename === 'admin.html' ||
    filename === 'client.html'
  ) {
    res.set('X-Robots-Tag', 'noindex, nofollow');
  }
  res.sendFile(filePath, (err) => {
    if (err) {
      console.error('[sendPublicPage]', { filename, filePath, publicDir: PUBLIC_DIR, err: err.message });
      if (!res.headersSent) {
        res.status(err.statusCode || 404).send(`Cannot serve ${filename}`);
      }
    }
  });
}

async function serveMapPage(req, res) {
  if (req.path.length > 1 && req.path.endsWith('/')) {
    const qi = req.originalUrl.indexOf('?');
    return res.redirect(301, req.path.replace(/\/+$/, '') + (qi >= 0 ? req.originalUrl.slice(qi) : ''));
  }
  const metroTarget = metroPathRedirect(req.path);
  if (metroTarget) {
    const keep = keepTrackingQuery(req.query);
    return res.redirect(301, metroTarget + (keep ? `?${keep}` : ''));
  }
  try {
    const data = await readPublicData();
    let locations = publicLocations(data.mockLocations);
    const catalog = taxonomy.mergeCatalog(data.masterCatalog);
    const decision = resolveSeoRequest({
      pathname: req.path,
      query: req.query,
      catalog,
      locations,
    });
    if (decision.redirect) return res.redirect(301, decision.redirect);
    if (decision.notFound) return sendHtmlNotFound(res);
    const landing = decision.landing;
    if (landing.loc) {
      const full = await readLocationDetail(landing.loc);
      if (full && !isLocationTrashed(full) && !isPublicTestLocation(full)) {
        locations = locations.map((row) => (row.id === full.id ? { ...row, ...full } : row));
      }
    }
    const seoData = { masterCatalog: catalog, mockLocations: locations };
    if (landing.loc) {
      const card = locations.find((row) => row && row.id === landing.loc);
      if (card) {
        seoData.claimInvites = { [card.id]: await inviteStats.inviteFor(card) };
      }
    }
    const seo = buildSeo(landing, seoData);
    let html = await readIndexHtmlTemplate();
    html = injectSeoIntoHtml(html, seo, {
      jsonLd: jsonLdGraph(seo, landing, seoData),
      bootScript: landingBootScript(landing),
      crawlerHtml: crawlerHtml(seo, landing, seoData),
      visibleHtml: visibleSeoHtml(seo, landing, seoData),
      landing,
      seoData,
      noindex: Boolean(decision.noindex),
      prevUrl: decision.prevUrl,
      nextUrl: decision.nextUrl,
    });
    res.set('Cache-Control', SEO_PAGE_CACHE);
    if (decision.noindex) res.set('X-Robots-Tag', 'noindex, follow');
    res.set('Content-Type', 'text/html; charset=utf-8');
    res.send(html);
  } catch (err) {
    console.error('[serveMapPage]', err);
    sendPublicPage(res, 'index.html');
  }
}

app.get('/', serveMapPage);
app.get('/kyiv', serveMapPage);
app.get('/kiev', serveMapPage);
app.get('/kyiv/:seg1', serveMapPage);
app.get('/kyiv/:seg1/:seg2', serveMapPage);
app.get('/kyiv/:seg1/:seg2/:seg3', serveMapPage);
app.get('/kiev/:seg1', serveMapPage);
app.get('/kiev/:seg1/:seg2', serveMapPage);
app.get('/kiev/:seg1/:seg2/:seg3', serveMapPage);
app.get('/p/:id', serveMapPage);
app.get('/index.html', (req, res) => {
  const landing = parseLanding({ pathname: '/', query: req.query });
  const keep = keepTrackingQuery(req.query);
  res.redirect(301, canonicalPath(landing) + (keep ? `?${keep}` : ''));
});

async function serveKotsyubynske(req, res) {
  const slug = String(req.params.slug || '').replace(/\/+$/, '');
  const keep = keepTrackingQuery(req.query);
  const withQuery = (target) => target + (keep ? `?${keep}` : '');
  // Known slugs redirect before any database read, including /kotsyubynske/.
  let target = kotsyubynskeToKyivPath(null, slug);
  if (!target) {
    try {
      const data = await readPublicData();
      target = kotsyubynskeToKyivPath(taxonomy.mergeCatalog(data.masterCatalog || {}), slug);
    } catch (err) {
      console.error('[kotsyubynske]', err);
      if (!res.headersSent) res.status(500).type('text/plain').send('Помилка сторінки');
      return;
    }
  }
  if (!target) return sendHtmlNotFound(res);
  res.set('Cache-Control', 'public, max-age=3600');
  return res.redirect(301, withQuery(target));
}

app.get('/kotsyubynske', serveKotsyubynske);
app.get('/kotsyubynske/:slug', serveKotsyubynske);
app.get('/kotsiubynske', serveKotsyubynske);
app.get('/kotsiubynske/:slug', serveKotsyubynske);
app.get('/kotsiubinske', serveKotsyubynske);
app.get('/kotsiubinske/:slug', serveKotsyubynske);

app.get('/robots.txt', (_req, res) => {
  res.set('Cache-Control', 'public, max-age=3600');
  res.type('text/plain').send(robotsTxt());
});

app.get('/google8adca38c98f2ae5a.html', (_req, res) => {
  res.set('Cache-Control', 'public, max-age=300');
  res.type('html').send('google-site-verification: google8adca38c98f2ae5a.html\n');
});

/** QR code (SVG) for a public card link with share UTM. Only /p/<id> on this site is encoded. */
app.get('/api/qr/:locId.svg', async (req, res) => {
  const id = String(req.params.locId || '');
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(id)) return res.status(400).end();
  try {
    const QRCode = require('qrcode');
    const target = `https://www.mapfix.com.ua/p/${encodeURIComponent(id)}?utm_source=share&utm_medium=qr&utm_campaign=card`;
    const svg = await QRCode.toString(target, { type: 'svg', margin: 1, width: 512, errorCorrectionLevel: 'M' });
    res.set('Content-Type', 'image/svg+xml');
    res.set('Cache-Control', 'public, max-age=86400, s-maxage=604800');
    return res.send(svg);
  } catch (err) {
    return res.status(500).end();
  }
});

app.get('/sitemap.xml', async (_req, res) => {
  try {
    const data = await readPublicData();
    const catalog = taxonomy.mergeCatalog(data.masterCatalog);
    const categories = Object.keys(catalog).map((key) => ({ key }));
    const subcats = Object.entries(catalog).flatMap(([cat, row]) =>
      Object.keys(row?.subcats || {}).map((sub) => ({ cat, sub }))
    );
    const locations = publicLocations(data.mockLocations)
      .filter((loc) => loc && loc.id)
      .slice(0, 5000)
      .map((loc) => ({
        id: loc.id,
        title: loc.title || '',
        lat: loc.lat,
        lng: loc.lng,
        cat: loc.cat,
        subcats: loc.subcats,
        address: loc.address || '',
        updatedAt: loc.updatedAt,
        claimedAt: loc.claimedAt,
        createdAt: loc.createdAt,
        lastmod: String(loc.updatedAt || loc.claimedAt || loc.createdAt || '').slice(0, 10),
      }));
    res.set('Cache-Control', 'public, max-age=1800, s-maxage=1800, stale-while-revalidate=86400');
    res.type('application/xml').send(sitemapXml({ categories, subcats, locations }));
  } catch (err) {
    console.error('[GET /sitemap.xml]', err);
    res.status(500).type('text/plain').send('sitemap error');
  }
});

app.get('/login.html', (req, res) => {
  sendPublicPage(res, 'login.html');
});

app.get('/login', (req, res) => {
  const params = new URLSearchParams(keepTrackingQuery(req.query));
  if (req.query.next) params.set('next', String(req.query.next).slice(0, 300));
  const qs = params.toString();
  res.redirect('/login.html' + (qs ? `?${qs}` : ''));
});

/** Keep ?role=provider, ?next=, ?token= etc. when redirecting pretty URLs to .html pages. */
function queryStringOf(req) {
  const url = String(req.originalUrl || '');
  const i = url.indexOf('?');
  return i >= 0 ? url.slice(i) : '';
}

app.get('/register.html', (req, res) => {
  sendPublicPage(res, 'register.html');
});

app.get('/register', (req, res) => {
  res.redirect('/register.html' + queryStringOf(req));
});

app.get('/forgot-password.html', (req, res) => {
  sendPublicPage(res, 'forgot-password.html');
});

app.get('/forgot-password', (req, res) => {
  res.redirect('/forgot-password.html' + queryStringOf(req));
});

app.get('/reset-password.html', (req, res) => {
  sendPublicPage(res, 'reset-password.html');
});

app.get('/reset-password', (req, res) => {
  res.redirect('/reset-password.html' + queryStringOf(req));
});

app.get('/link-telegram.html', (req, res) => {
  sendPublicPage(res, 'link-telegram.html');
});

app.get('/link-telegram', (req, res) => {
  res.redirect('/link-telegram.html' + queryStringOf(req));
});

app.get('/api/telegram/status', (_req, res) => {
  res.json({ ok: true, ...getTelegramStatus() });
});

app.get('/admin', (req, res) => {
  if (!canAccessAdmin(req)) {
    const next = String(req.originalUrl || '/admin').startsWith('/admin') ? req.originalUrl : '/admin';
    return res.redirect('/login.html?next=' + encodeURIComponent(next));
  }
  res.set('Cache-Control', 'no-store');
  res.set('X-Robots-Tag', 'noindex, nofollow');
  analyticsEvents.setNotrackCookie(res);
  res.sendFile(path.resolve(PUBLIC_DIR, 'admin.html'));
});

app.get('/admin.html', (req, res) => {
  res.redirect('/admin');
});

app.get('/client', (req, res) => {
  const user = getSessionUser(req);
  if (!user || user.role !== 'client') {
    return res.redirect('/login.html?next=/client');
  }
  res.set('Cache-Control', 'no-store');
  res.set('X-Robots-Tag', 'noindex, nofollow');
  res.sendFile(path.resolve(PUBLIC_DIR, 'client.html'));
});

app.get('/client.html', (req, res) => {
  res.redirect('/client');
});

app.get('/api/me', async (req, res) => {
  const user = getSessionUser(req);
  if (!user) {
    return res.json({ loggedIn: false });
  }
  try {
    const data = await readData();
    const fullUser = (await readUsers()).find((u) => u.id === user.id) || user;
    if (fullUser.phone && !fullUser.telegramId) {
      fullUser.telegramId = await getTelegramIdForPhone(fullUser.phone);
    }
    const publicUser = await toPublicUserWithProfile(fullUser, data);
    res.json({ loggedIn: true, user: publicUser });
  } catch (err) {
    console.error(err);
    res.json({ loggedIn: true, user });
  }
});

function attributionArgs(req) {
  const body = req?.body && typeof req.body === 'object' ? req.body : {};
  return { sid: body.sid, utm: body.utm, ref: body.ref, path: body.path };
}

analyticsEvents.setLocationResolver(async (id) => {
  try {
    const data = await readPublicData();
    return (data.mockLocations || []).find((loc) => String(loc.id) === String(id)) || null;
  } catch (_) {
    return null;
  }
});

/** Public KPI counters ignore /admin, the admin role, and browsers with mf_notrack. */
function countsPublicKpi(req) {
  const body = req?.body && typeof req.body === 'object' ? req.body : {};
  return analyticsEvents.isPublicKpiTraffic(req, { path: body.path, role: getSessionUser(req)?.role });
}

async function recordAccountEvent(req, { type, user, method }) {
  const field = type === 'register' ? 'registers' : type === 'login' ? 'logins' : null;
  if (field && analyticsEvents.isPublicKpiTraffic(req, { path: req.body?.path, role: user?.role })) {
    analytics.bumpTotal(field).catch(() => {});
  }
  await analyticsEvents.logEvent(req, {
    type,
    user,
    meta: method ? { method: String(method).slice(0, 24) } : null,
    ...attributionArgs(req),
  });
}

function registerFailureReason(code) {
  const reason = String(code || 'error')
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '')
    .slice(0, 48);
  return reason || 'error';
}

/** Failed signup only. No login, email, phone or password. Not a map request. */
async function logRegisterFailure(req, code) {
  const role = String(req.body?.role || '').trim();
  const safeRole = role === 'provider' || role === 'client' ? role : '';
  const path = String(req.body?.path || '').slice(0, 160);
  await analyticsEvents.logEvent(req, {
    type: 'register',
    meta: { failed: 1, reason: registerFailureReason(code), role: safeRole },
    path,
    ...attributionArgs(req),
  });
}

async function logClaimStage(req, locationId, stage) {
  if (stage !== 'success' && stage !== 'mismatch') return;
  await analyticsEvents.logEvent(req, {
    type: 'claim',
    locationId,
    meta: stage === 'mismatch' ? { stage: 'mismatch' } : { stage: 'success' },
    ...attributionArgs(req),
  });
}

app.post('/api/register/fail', authRateLimit, async (req, res) => {
  try {
    await logRegisterFailure(req, req.body?.reason || 'client');
    res.json({ ok: true });
  } catch (err) {
    console.warn('[register/fail]', err.message);
    res.json({ ok: true });
  }
});

app.post('/api/register', authRateLimit, async (req, res) => {
  try {
    const login = req.body.login?.trim().toLowerCase();
    const password = req.body.password;
    const role = req.body.role;
    const companyName = req.body.companyName?.trim();
    const emailRaw = req.body.email?.trim().toLowerCase() || '';
    const phoneRaw = req.body.phone?.trim() || '';
    const categoryKey = String(req.body.categoryKey || req.body.serviceCategory || '').trim();

    if (!login || !LOGIN_RE.test(login)) {
      await logRegisterFailure(req, 'login_format');
      return res.status(400).json({
        error:
          'Логін: лише латинські літери, цифри, крапка, _ або - (3–32 символи). Українською не можна.',
      });
    }
    if (!password || String(password).length < 6 || String(password).length > 128) {
      await logRegisterFailure(req, 'password_length');
      return res.status(400).json({ error: 'Пароль має містити від 6 до 128 символів' });
    }
    if (emailRaw && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailRaw)) {
      await logRegisterFailure(req, 'email');
      return res.status(400).json({ error: 'Некоректний email' });
    }
    if (!VALID_ROLES.includes(role)) {
      await logRegisterFailure(req, 'role');
      return res.status(400).json({ error: "Роль має бути 'client' або 'provider'" });
    }
    if (role === 'provider' && !companyName) {
      await logRegisterFailure(req, 'company');
      return res.status(400).json({ error: 'Для провайдера вкажіть назву компанії' });
    }

    const normalizedPhone = phoneRaw ? normalizePhone(phoneRaw) : '';
    if (phoneRaw && (!normalizedPhone || normalizedPhone.replace(/\D/g, '').length < 10)) {
      await logRegisterFailure(req, 'phone');
      return res.status(400).json({ error: 'Вкажіть коректний номер телефону' });
    }

    let serviceCategories = [];
    let serviceSubcategories = [];
    let registrationExtra = { otherService: '', licenseNote: '', needsModeration: false };
    let catalog = {};
    try {
      const localRaw = await fsPromises.readFile(DATA_FILE, 'utf8');
      catalog = ensureDataShape(JSON.parse(localRaw)).masterCatalog || {};
    } catch (_) {
      catalog = {};
    }
    if (role === 'provider') {
      const resolvedCategory = taxonomy.resolveProviderCategory(
        {
          categoryKey,
          subcategoryKey: req.body.subcategoryKey,
          otherService: req.body.otherService,
          licenseNote: req.body.licenseNote,
        },
        catalog
      );
      if (!resolvedCategory.ok) {
        await logRegisterFailure(req, 'category');
        return res.status(400).json({ error: resolvedCategory.error });
      }
      serviceCategories = resolvedCategory.serviceCategories;
      serviceSubcategories = resolvedCategory.serviceSubcategories;
      registrationExtra = resolvedCategory;
    }

    const { data: existingUser, error: lookupError } = await supabaseClient
      .from(USERS_TABLE)
      .select('id')
      .eq('login', login)
      .maybeSingle();
    if (lookupError) {
      console.error(lookupError);
      await logRegisterFailure(req, 'login_check');
      return res.status(500).json({ error: 'Помилка перевірки логіну' });
    }
    if (existingUser) {
      await logRegisterFailure(req, 'login_taken');
      return res.status(409).json({ error: 'Користувач з таким логіном вже існує' });
    }

    const passwordHash = await bcrypt.hash(String(password), BCRYPT_ROUNDS);
    const newUser = {
      id: crypto.randomUUID(),
      login,
      passwordHash,
      role,
    };
    if (emailRaw) newUser.email = emailRaw;
    if (normalizedPhone) newUser.phone = normalizedPhone;

    const { error: insertError } = await supabaseClient
      .from(USERS_TABLE)
      .insert(toUserRow(newUser));
    if (insertError) {
      console.error(insertError);
      if (insertError.code === '23505' && String(insertError.message).includes('email')) {
        await logRegisterFailure(req, 'email_taken');
        return res.status(409).json({ error: 'Цей email уже використовується' });
      }
      if (insertError.code === '23505' && String(insertError.message).includes('phone')) {
        await logRegisterFailure(req, 'phone_taken');
        return res.status(409).json({ error: 'Цей телефон уже використовується' });
      }
      await logRegisterFailure(req, 'save');
      return res.status(500).json({ error: 'Помилка збереження користувача' });
    }

    const providerProfile =
      role === 'provider'
        ? {
            companyName,
            phone: normalizedPhone || phoneRaw || '',
            serviceCategories,
            serviceSubcategories,
            customSubcategories: [],
            createdAt: new Date().toISOString(),
          }
        : null;

    if (providerProfile) {
      try {
        const saved = await upsertProviderProfile(newUser.id, providerProfile);
        invalidateReadDataCache();
        if (!saved.ok && !saved.missing) {
          console.warn('[register] provider profile:', saved.error?.message || saved.error);
        }
        // Best-effort local cache (may be read-only on Vercel)
        try {
          const raw = await fsPromises.readFile(DATA_FILE, 'utf8');
          const local = ensureDataShape(JSON.parse(raw));
          local.providerProfiles[newUser.id] = providerProfile;
          await fsPromises.writeFile(DATA_FILE, JSON.stringify(local, null, 2), 'utf8');
        } catch (localErr) {
          console.warn('[register] local profile skip:', localErr.message);
        }
      } catch (profileErr) {
        console.warn('[register] provider profile skip:', profileErr.message);
      }
    }

    if (role === 'provider' && registrationExtra.needsModeration) {
      const lines = [];
      if (registrationExtra.otherService) {
        lines.push(`Пропозиція послуги: ${registrationExtra.otherService}`);
      }
      if (registrationExtra.licenseNote) {
        lines.push(`Номер ліцензії або свідоцтва: ${registrationExtra.licenseNote}`);
      }
      if (companyName) lines.push(`Бізнес: ${companyName}`);
      lines.push('Категорію автоматично не створено. Потрібна модерація.');
      try {
        await supportTickets.createTicket({
          user: newUser,
          subject: registrationExtra.otherService ? 'Пропозиція нової послуги' : 'Дані ліцензії фахівця',
          message: lines.join('\n'),
        });
      } catch (err) {
        console.warn('[register] moderation:', err.message);
      }
    }

    setSessionUser(res, newUser);
    await recordAccountEvent(req, { type: 'register', user: newUser, method: 'password' });

    const registerNext = String(req.body?.next || '').trim();
    const claimLocationId =
      String(req.body?.locationId || '').trim() || claimInvite.locationIdFromClaimNext(registerNext);
    const fromCardCta =
      String(req.body?.utm?.source || req.body?.utm?.utm_source || '').trim() === 'card_cta' ||
      registerNext.includes('claim=1');
    if (fromCardCta) {
      await logClaimFunnel(req, 'claim_registration_completed', claimLocationId, newUser);
    }

    let claimedOnRegister = [];
    let pendingClaim = null;
    if (claimLocationId) {
      const fresh = await readData();
      const target = findLocation(fresh, claimLocationId);
      if (target && !isLocationTrashed(target) && !target.providerId) {
        await logClaimFunnel(req, 'claim_submitted', claimLocationId, newUser);
        const created = await openClaimReviewRequest(req, {
          loc: target,
          user: newUser,
          userPhone: normalizedPhone,
          note: reviewNoteForReason('register'),
        });
        if (created.ok) pendingClaim = created.request;
      }
    }

    let telegramLink = null;
    if (normalizedPhone && isTelegramConfigured() && process.env.TELEGRAM_BOT_USERNAME) {
      try {
        const { token, expiresAt, phone: savedPhone } = await createTelegramLinkToken({
          userId: newUser.id,
          phone: normalizedPhone,
        });
        telegramLink = {
          botUrl: getTelegramBotLink(token),
          expiresAt,
          phone: savedPhone,
        };
      } catch (linkErr) {
        console.warn('[register] telegram link skip:', linkErr.message);
      }
    }

    const data = ensureDataShape({
      providerProfiles: providerProfile ? { [newUser.id]: providerProfile } : {},
      mockLocations: [],
      masterCatalog: catalog,
    });
    res.status(201).json({
      ok: true,
      user: await toPublicUserWithProfile(newUser, data),
      telegramLink,
      nextStep: telegramLink
        ? 'open_telegram'
        : 'done',
      claimedCount: claimedOnRegister.length,
      locations: claimedOnRegister.map(publicClaimPreview),
      pendingReview: Boolean(pendingClaim),
      request: pendingClaim,
      message: claimedOnRegister.length
        ? `Акаунт створено. Закладів на ваше імʼя: ${claimedOnRegister.length}.`
        : pendingClaim
          ? claimRequests.pendingReviewMessage()
          : telegramLink
            ? 'Акаунт створено. Відкрийте Telegram-бота, щоб отримувати коди входу.'
            : 'Акаунт створено. Можна входити логіном і паролем.',
    });
  } catch (err) {
    console.error(err);
    await logRegisterFailure(req, 'server');
    res.status(500).json({ error: 'Помилка реєстрації' });
  }
});

app.get('/api/auth/oauth-config', (_req, res) => {
  res.json(oauthPublicConfig());
});

async function finishOauthSignIn(req, res, result) {
  if (!result.ok) {
    const status =
      result.error === 'google_not_configured' || result.error === 'apple_not_configured'
        ? 503
        : 401;
    const messages = {
      google_not_configured: 'Google-вхід ще не налаштовано (GOOGLE_CLIENT_ID)',
      apple_not_configured: 'Apple-вхід ще не налаштовано (APPLE_CLIENT_ID)',
      invalid_token: 'Невірний токен авторизації',
      invalid_nonce: 'Помилка безпеки Apple Sign In. Спробуйте ще раз',
      email_not_verified: 'Email Google/Apple не підтверджено. Використайте інший акаунт',
    };
    return res.status(status).json({
      ok: false,
      error: result.error,
      message: messages[result.error] || 'Не вдалося увійти через Google/Apple',
    });
  }

  if (result.created && result.user.role === 'provider' && result.profileCompany) {
    const profile = {
      companyName: result.profileCompany,
      phone: '',
      serviceCategories: [],
      serviceSubcategories: [],
      customSubcategories: [],
      createdAt: new Date().toISOString(),
    };
    try {
      await upsertProviderProfile(result.user.id, profile);
      invalidateReadDataCache();
    } catch (err) {
      console.warn('[oauth] provider profile:', err.message);
    }
  }

  setSessionUser(res, result.user);
  await recordAccountEvent(req, {
    type: result.created ? 'register' : 'login',
    user: result.user,
    method: String(result.provider || 'oauth'),
  });
  const data = await readData();
  return res.json({
    ok: true,
    created: Boolean(result.created),
    provider: result.provider,
    user: await toPublicUserWithProfile(result.user, data),
  });
}

app.post('/api/auth/google', authRateLimit, async (req, res) => {
  try {
    const result = await signInWithGoogle({
      idToken: req.body?.credential || req.body?.idToken,
      role: req.body?.role,
      companyName: req.body?.companyName,
      next: req.body?.next,
    });
    await finishOauthSignIn(req, res, result);
  } catch (err) {
    console.error('[POST /api/auth/google]', err);
    res.status(500).json({ error: 'Помилка Google-входу' });
  }
});

app.post('/api/auth/apple', authRateLimit, async (req, res) => {
  try {
    const result = await signInWithApple({
      idToken: req.body?.idToken || req.body?.identityToken,
      rawNonce: req.body?.rawNonce || req.body?.nonce,
      role: req.body?.role,
      companyName: req.body?.companyName,
      name: req.body?.name || req.body?.fullName,
      next: req.body?.next,
    });
    await finishOauthSignIn(req, res, result);
  } catch (err) {
    console.error('[POST /api/auth/apple]', err);
    res.status(500).json({ error: 'Помилка Apple-входу' });
  }
});

app.post('/api/login', authRateLimit, async (req, res) => {
  try {
    const inputLogin = req.body.login?.trim().toLowerCase();
    const password = req.body.password;

    if (!inputLogin || !password || String(password).length > 128 || String(inputLogin).length > 64) {
      return res.status(400).json({ error: 'Вкажіть логін і пароль' });
    }

    const user = await findUserByLogin(inputLogin);
    if (!user) {
      return res.status(401).json({ error: 'Користувача не знайдено' });
    }
    const match = await bcrypt.compare(String(password), user.passwordHash);
    if (!match) {
      return res.status(401).json({ error: 'Невірний пароль' });
    }

    setSessionUser(res, user);
    const data = await readData();
    await recordAccountEvent(req, { type: 'login', user, method: 'password' });
    res.json({ ok: true, user: await toPublicUserWithProfile(user, data) });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Помилка входу' });
  }
});

app.post('/api/logout', (req, res) => {
  clearAuthCookie(res);
  res.json({ ok: true });
});

app.post('/api/auth/telegram/link', authRateLimit, requireAuth, async (req, res) => {
  try {
    if (!isTelegramConfigured()) {
      return res.status(503).json({
        error: 'bot_not_configured',
        message: 'Telegram-бот не налаштовано. Додайте TELEGRAM_BOT_TOKEN у .env',
      });
    }

    const sessionUser = getSessionUser(req);
    let phone = req.body?.phone?.trim();

    if (!phone) {
      const { data: row, error: userError } = await supabaseClient
        .from(USERS_TABLE)
        .select('phone')
        .eq('id', sessionUser.id)
        .maybeSingle();
      if (userError) throw new Error(userError.message);
      phone = row?.phone || '';
    }

    const normalizedPhone = normalizePhone(phone);
    if (!normalizedPhone || normalizedPhone.replace(/\D/g, '').length < 10) {
      return res.status(400).json({ error: 'Вкажіть коректний номер телефону' });
    }

    if (!process.env.TELEGRAM_BOT_USERNAME) {
      return res.status(503).json({
        error: 'bot_username_missing',
        message: 'Додайте TELEGRAM_BOT_USERNAME у .env (без @)',
      });
    }

    const { token, expiresAt, phone: savedPhone } = await createTelegramLinkToken({
      userId: sessionUser.id,
      phone: normalizedPhone,
    });

    res.json({
      ok: true,
      token,
      botUrl: getTelegramBotLink(token),
      expiresAt,
      phone: savedPhone,
    });
  } catch (err) {
    console.error('[POST /api/auth/telegram/link]', err);
    if (String(err.message).includes('phone_or_telegram_conflict')) {
      return res.status(409).json({ error: 'Цей номер уже привʼязаний до іншого акаунта' });
    }
    res.status(500).json({ error: 'Не вдалося створити посилання для Telegram' });
  }
});

app.use(
  '/api/auth',
  authRateLimit,
  createAuthRouter({
    jwtSecret: JWT_SECRET,
    toPublicUserWithProfile,
    readData,
  })
);

// Keep-warm / liveness probe: no DB, never cached.
app.get('/api/ping', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ ok: true, t: Date.now() });
});

// Groups, synonyms and new keys. Static, no Supabase. Not part of /api/data.
app.get('/taxonomy.json', (_req, res) => {
  res.set('Cache-Control', 'public, max-age=86400, s-maxage=604800, stale-while-revalidate=2592000');
  res.json(taxonomy.publicTaxonomy());
});

// Squares of the same public catalog /api/data already caches. One read of
// that snapshot, then a slice. No extra Supabase select.
app.get('/api/map/cells', async (req, res) => {
  try {
    const ids = mapCells.parseCellIds(req.query.ids);
    if (!ids.length) return res.status(400).json({ error: 'Потрібні квадрати карти' });
    res.set('Cache-Control', PUBLIC_JSON_CACHE);
    const data = await readPublicData();
    const cells = mapCells.locationsInCells(publicLocations(data.mockLocations), ids);
    res.json({ cells });
  } catch (err) {
    console.error('[GET /api/map/cells]', err);
    res.status(500).json({ error: 'Не вдалося прочитати квадрат карти' });
  }
});

app.get('/api/map/index.json', async (req, res) => {
  try {
    res.set('Cache-Control', PUBLIC_JSON_CACHE);
    const data = await readPublicData();
    const locations = [];
    for (const loc of publicLocations(data.mockLocations)) {
      const slim = mapCells.slimMapLocation(loc);
      if (slim) locations.push(slim);
    }
    res.json({ locations });
  } catch (err) {
    console.error('[GET /api/map/index.json]', err);
    res.status(500).json({ error: 'Не вдалося прочитати індекс карти' });
  }
});

// Readiness: one cheap read of locations. No error text in the body.
app.get('/api/health', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const started = Date.now();
  let database = 'error';
  try {
    const { error } = await supabaseClient.from('locations').select('id').limit(1);
    if (error) logError('health', error, { method: req.method, path: req.path });
    else database = 'ok';
  } catch (err) {
    logError('health', err, { method: req.method, path: req.path });
  }
  const ok = database === 'ok';
  res.status(ok ? 200 : 503).json({ ok, database, ms: Date.now() - started });
});

// Dropped from /api/data. Reviews, hours, schedule and photos load with the card.
const PUBLIC_LOC_OMIT = [
  'createdAt',
  'updatedAt',
  'importSource',
  'claimedAt',
  'deletedAt',
  'deletedReason',
  'customSubcats',
  'googlePlaceId',
  'businessStatus',
  'lastReviewAt',
  'reviewDates',
  'importMeta',
  'reviews',
  'workingHours',
  'schedule',
  'photos',
];

function toPublicMapLocation(loc) {
  const out = { ...loc };
  for (const key of PUBLIC_LOC_OMIT) delete out[key];
  return out;
}

function toPublicLocationDetail(loc, catalog) {
  const reviews = Array.isArray(loc.reviews) ? loc.reviews.slice(0, 40) : [];
  const schedule =
    loc.schedule && typeof loc.schedule === 'object' && !Array.isArray(loc.schedule) ? loc.schedule : {};
  const detail = {
    id: loc.id,
    reviews,
    reviewsCount: Number(loc.reviewsCount) || 0,
    rating: Number(loc.rating) || 0,
    workingHours: loc.workingHours || '',
    schedule,
    photos: Array.isArray(loc.photos) ? loc.photos : [],
    text: publicCardTextWithCredit(loc, catalog || {}),
  };
  const meta = loc.importMeta && typeof loc.importMeta === 'object' ? loc.importMeta : null;
  const telegramUsername = String(loc.telegramUsername || loc.telegram || meta?.telegramUsername || '')
    .replace(/^@/, '')
    .trim();
  if (telegramUsername) detail.telegramUsername = telegramUsername;
  const placeId = meta?.placeId || loc.googlePlaceId || '';
  const mapsUrl = meta?.mapsUrl || '';
  if (placeId || mapsUrl) {
    detail.importMeta = { placeId: String(placeId), mapsUrl: String(mapsUrl) };
  }
  return detail;
}

app.get('/api/data', async (req, res) => {
  try {
    // Public, non-personalized payload: short CDN cache keeps the map fast.
    res.set('Cache-Control', PUBLIC_JSON_CACHE);
    const [data, clicksRes] = await Promise.all([
      readPublicData(),
      fetchCatalogClicksMap().catch((err) => {
        console.warn('[GET /api/data] catalog clicks skip:', err.message);
        return { ok: false, clicks: {} };
      }),
    ]);
    const catalogClicks = clicksRes.ok ? clicksRes.clicks || {} : {};
    const publicData = publicCatalogPayload(data);
    // The map asks for the catalog only. Pins come from /api/map/cells.
    const pointsOff = String(req.query.points || '') === '0';
    const locations = pointsOff
      ? []
      : publicLocations(publicData.mockLocations).map((loc) => {
          const out = toPublicMapLocation(loc);
          // Render-time only. The sentence is built from the full card, including
          // hours, before those fields are dropped from the map payload.
          if (isImportTemplateText(loc.text)) out.text = publicCardTextWithCredit(loc, publicData.masterCatalog);
          return out;
        });
    // Public endpoint: never expose account/profile phones. The map only needs
    // the company name of providers that own a published card.
    const providerProfiles = {};
    for (const loc of locations) {
      const pid = loc.providerId;
      if (!pid || providerProfiles[pid]) continue;
      const profile = data.providerProfiles?.[pid];
      if (profile) providerProfiles[pid] = { companyName: profile.companyName || '' };
    }
    res.json({
      masterCatalog: data.masterCatalog,
      mockLocations: locations,
      providerProfiles,
      catalogClicks,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Не вдалося прочитати data.json' });
  }
});

app.get('/api/locations/:id', async (req, res) => {
  try {
    const id = String(req.params.id || '').trim();
    if (!id || id.length > 80) return res.status(400).json({ error: 'location id required' });
    res.set('Cache-Control', PUBLIC_JSON_CACHE);
    const [data, full] = await Promise.all([readPublicData(), readLocationDetail(id)]);
    const loc = full && publicLocations([full])[0];
    if (!loc) return res.status(404).json({ error: 'Локацію не знайдено' });
    const detail = toPublicLocationDetail(loc, data.masterCatalog);
    detail.claimInvite = await inviteStats.inviteFor(loc);
    res.json({ location: detail });
  } catch (err) {
    console.error('[GET /api/locations/:id]', err);
    res.status(500).json({ error: 'Не вдалося прочитати локацію' });
  }
});

app.post('/api/catalog/click', analyticsRateLimit, async (req, res) => {
  try {
    const type = String(req.body?.type || '').trim();
    const categoryKey = String(req.body?.categoryKey || '').trim();
    const subcategoryKey = String(req.body?.subcategoryKey || '').trim();
    const serviceName = String(req.body?.serviceName || '').trim();

    let clickKey = '';
    if (type === 'category') {
      if (!categoryKey) return res.status(400).json({ error: 'categoryKey required' });
      clickKey = categoryClickKey(categoryKey);
    } else if (type === 'subcategory') {
      if (!categoryKey || !subcategoryKey) {
        return res.status(400).json({ error: 'categoryKey and subcategoryKey required' });
      }
      clickKey = subcategoryClickKey(categoryKey, subcategoryKey);
    } else if (type === 'service') {
      if (!categoryKey || !subcategoryKey || !serviceName) {
        return res.status(400).json({ error: 'categoryKey, subcategoryKey and serviceName required' });
      }
      clickKey = serviceClickKey(categoryKey, subcategoryKey, serviceName);
    } else {
      return res.status(400).json({ error: 'type must be category | subcategory | service' });
    }

    const meta = { kind: type };
    if (categoryKey) meta.cat = categoryKey.slice(0, 48);
    if (subcategoryKey) meta.sub = subcategoryKey.slice(0, 48);
    if (serviceName) meta.service = serviceName.slice(0, 80);
    await analyticsEvents.logEvent(req, {
      type: 'catalog_click',
      meta,
      ...attributionArgs(req),
    });

    if (!countsPublicKpi(req)) {
      return res.json({ ok: true, clickKey, skippedKpi: true });
    }

    const result = await incrementCatalogClick(clickKey);
    if (!result.ok) {
      // Table may be absent until 011/015 is applied — don't break map UX.
      if (result.missing) {
        return res.json({
          ok: true,
          skipped: true,
          reason: 'catalog_clicks_missing',
          clickKey,
        });
      }
      throw result.error || new Error('increment failed');
    }

    res.json({ ok: true, clickKey, clicks: result.clicks });
  } catch (err) {
    console.error('[POST /api/catalog/click]', err);
    res.status(500).json({ error: 'Не вдалося зберегти клік' });
  }
});

app.post('/api/analytics/page', analyticsRateLimit, async (req, res) => {
  try {
    const user = getSessionUser(req);
    const tasks = [analyticsEvents.logEvent(req, { type: 'page_view' })];
    if (countsPublicKpi(req)) {
      tasks.push(
        analytics.trackPageView({
          path: req.body?.path,
          sid: req.body?.sid,
          role: user?.role || 'guest',
          utm: req.body?.utm,
        })
      );
    }
    await Promise.all(tasks);
    res.json({ ok: true });
  } catch (err) {
    console.warn('[analytics page]', err.message);
    res.json({ ok: true, skipped: true });
  }
});

app.post('/api/analytics/search', analyticsRateLimit, async (req, res) => {
  try {
    const built = analyticsEvents.buildSearchMeta({
      query: req.body?.query,
      source: req.body?.source,
      resultCount: req.body?.result_count ?? req.body?.resultCount,
      matched: req.body?.matched,
      engine: req.body?.engine,
      service: req.body?.service,
      subcategory: req.body?.subcategory,
      area: req.body?.area,
      router: req.body?.router,
    });
    if (!built.meta.q || built.meta.q.length < 2) {
      return res.json({ ok: true, skipped: true });
    }
    const tasks = [
      analyticsEvents.logEvent(req, {
        type: 'search',
        meta: built.meta,
        resultCount: built.resultCount,
        ...attributionArgs(req),
      }),
    ];
    if (countsPublicKpi(req)) {
      tasks.push(
        analytics.trackSearch({
          query: built.meta.q,
          source: built.source,
          matched: built.meta.matched,
          resultCount: built.resultCount,
          path: req.body?.path,
          role: getSessionUser(req)?.role,
        })
      );
    }
    await Promise.all(tasks);
    res.json({ ok: true });
  } catch (err) {
    console.warn('[analytics search]', err.message);
    res.json({ ok: true, skipped: true });
  }
});

app.post('/api/analytics/heartbeat', analyticsRateLimit, async (req, res) => {
  try {
    const user = getSessionUser(req);
    if (!countsPublicKpi(req)) {
      return res.json({ ok: true, skipped: 'admin' });
    }
    const result = await analytics.heartbeat({
      sid: req.body?.sid,
      path: req.body?.path,
      role: user?.role || 'guest',
    });
    res.json({ ok: true, online: result.online || 0 });
  } catch (err) {
    console.warn('[analytics heartbeat]', err.message);
    res.json({ ok: true, skipped: true });
  }
});

app.post('/api/analytics/event', analyticsRateLimit, async (req, res) => {
  try {
    const name = String(req.body?.name || '').trim();
    const map = {
      location_open: 'locationOpens',
      order: 'orders',
      favorite: 'favorites',
      login: 'logins',
      register: 'registers',
      claim: 'claims',
      support: 'supportTickets',
      report: 'reports',
      donate: 'donateClicks',
      subscribe: 'subscribeClicks',
      map_load: 'mapLoads',
      call: 'callClicks',
      directions: 'directionsClicks',
      share: 'shareClicks',
      dive: 'diveClicks',
      map_focus: 'mapFocusClicks',
    };
    if (map[name] && countsPublicKpi(req)) await analytics.bumpTotal(map[name]);
    if (name === 'pwa_banner' || name === 'pwa_install') {
      await analyticsEvents.logEvent(req, {
        type: 'pwa',
        meta: { kind: name === 'pwa_install' ? 'install' : 'banner' },
        ...attributionArgs(req),
      });
    }
    res.json({ ok: true });
  } catch (err) {
    res.json({ ok: true, skipped: true });
  }
});

app.get('/api/admin/analytics', requireAuth, requireAdmin, async (req, res) => {
  try {
    const [data, clicksRes, orders, users, billingOverview] = await Promise.all([
      readData(),
      fetchCatalogClicksMap(),
      readOrders().catch(() => []),
      readUsers().catch(() => []),
      billing.adminOverview({}).catch(() => ({ stats: {} })),
    ]);
    const locations = (data.mockLocations || []).filter((l) => !isLocationTrashed(l));
    const [report, reports, live] = await Promise.all([
      analytics.buildAdminReport({
        catalogClicks: clicksRes.clicks || {},
        masterCatalog: data.masterCatalog || {},
        locations,
        ordersTotal: Array.isArray(orders) ? orders.length : 0,
        usersTotal: Array.isArray(users) ? users.length : 0,
        providersCount: Array.isArray(users) ? users.filter((u) => u.role === 'provider').length : 0,
        clientsCount: Array.isArray(users) ? users.filter((u) => u.role === 'client').length : 0,
        billingStats: billingOverview.stats || null,
      }),
      reportsMod.listReports().catch(() => []),
      analytics.liveSnapshot(),
    ]);
    const traffic = await analyticsRollups.buildAdminTraffic({
      query: req.query || {},
      locations,
      reports,
      catalog: data.masterCatalog || {},
    });
    const period = traffic.period || {};
    const claimFunnel = await buildClaimFunnelPayload(req.query || {}, locations).catch((err) => {
      console.warn('[admin analytics] claim funnel', err.message);
      return { available: false, funnel: null };
    });
    res.json({
      ok: true,
      ...report,
      ...traffic,
      claimFunnel,
      live,
      kpis: {
        ...(report.kpis || {}),
        callClicks: period.calls || 0,
        directionsClicks: period.directions || 0,
        chatClicks: period.chats || 0,
        shareClicks: period.shares || 0,
        favoriteClicks: period.favorites || 0,
        orderClicks: period.orders || 0,
        diveClicks: period.dives || 0,
        mapFocusClicks: period.mapFocus || 0,
        claimClicks: period.claims || 0,
        reviewClicks: period.reviews || 0,
        reportClicks: period.reports || 0,
        callRate: period.callRate || 0,
        searchesPeriod: period.searches || 0,
        locationOpensPeriod: period.views || 0,
      },
      daily: traffic.daily,
      catalogClicksMissing: Boolean(clicksRes.missing),
    });
  } catch (err) {
    console.error('[admin analytics]', err);
    res.status(500).json({ error: 'Не вдалося завантажити аналітику' });
  }
});

/** Contact actions per week / card / traffic channel. ?weeks=8 (1–26). */
app.get('/api/admin/analytics/contacts', requireAuth, requireAdmin, async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    const data = await readData();
    const locations = (data.mockLocations || []).map((l) => ({ id: l.id, title: l.title }));
    const payload = await contactMetrics.loadContactMetrics({ weeks: req.query.weeks, locations });
    res.json(payload);
  } catch (err) {
    console.error('[admin analytics contacts]', err);
    res.status(500).json({ error: 'Не вдалося порахувати контакти' });
  }
});

/**
 * Drill-down: individual events with grouping by card / day / device / source.
 * ?type=call | call,directions | cta | location | page_view | view | search | register | login | pwa | donate | subscribe | all
 * &range=today|yesterday|7d|30d|90d|all  or  &from=YYYY-MM-DD&to=YYYY-MM-DD  (Kyiv days)
 * &locationId=… &userId=… &limit=50 (max 200) &offset=0 &includeAdmin=1
 */
app.get('/api/admin/analytics/events', requireAuth, requireAdmin, async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    const range = analyticsEvents.parseRange(req.query || {});
    const types = analyticsEvents.resolveTypes(req.query.type);
    const locationId = String(req.query.locationId || '').trim().slice(0, 80) || null;
    const userId = String(req.query.userId || '').trim().slice(0, 64) || null;
    const includeAdmin = String(req.query.includeAdmin || '') === '1';
    const [fetched, data, users, clicksRes] = await Promise.all([
      analyticsEvents.fetchEvents({ types, from: range.from, to: range.to, locationId, userId }),
      readData(),
      readUsers().catch(() => []),
      locationId ? fetchCatalogClicksMap().catch(() => ({ clicks: {} })) : Promise.resolve(null),
    ]);
    if (!fetched.ok) {
      if (fetched.missing) {
        return res.json({
          ok: false,
          missing: true,
          error: 'Таблиця analytics_events відсутня — виконайте міграцію 020_analytics_events.sql',
        });
      }
      throw fetched.error || new Error('events read failed');
    }
    const allRows = fetched.rows;
    const rows = includeAdmin ? allRows : allRows.filter((r) => !analyticsEvents.isExcludedEventRow(r));
    const sessionSources = await analyticsEvents
      .sessionSourcesFor(
        rows.filter((r) => !r.utm_source && !r.referrer_host).map((r) => r.session_id),
        range.to
      )
      .catch(() => new Map());
    const drill = analyticsEvents.buildDrill(rows, {
      locations: data.mockLocations || [],
      users,
      profiles: data.providerProfiles || {},
      catalog: data.masterCatalog || {},
      sessionSources,
      range,
      limit: req.query.limit,
      offset: req.query.offset,
    });

    let location = null;
    if (locationId) {
      const l = (data.mockLocations || []).find((x) => String(x.id) === locationId);
      if (l) {
        const owner = l.providerId ? data.providerProfiles?.[l.providerId] : null;
        location = {
          id: l.id,
          title: l.title || l.id,
          catName: data.masterCatalog?.[l.cat]?.name || l.cat || '',
          address: l.address || '',
          viewsAllTime: Number(l.views) || 0,
          ownerName: owner?.companyName || (l.providerId ? 'є власник' : ''),
          photos: Array.isArray(l.photos) ? l.photos.length : 0,
          prices: Object.keys(l.prices || {}).length,
          trashed: isLocationTrashed(l),
          url: `/p/${encodeURIComponent(l.id)}`,
          allTime: locationClickStatsFromMap(clicksRes?.clicks || {}, l.id),
        };
      }
    }

    res.json({
      ok: true,
      types: types || 'all',
      location,
      truncated: Boolean(fetched.truncated),
      adminExcluded: allRows.length - rows.length,
      generatedAt: new Date().toISOString(),
      ...drill,
    });
  } catch (err) {
    console.error('[admin analytics events]', err);
    res.status(500).json({ error: 'Не вдалося завантажити події' });
  }
});

/** Drill-down lists behind the "state" tiles (users, cards, Pro). */
app.get('/api/admin/analytics/list', requireAuth, requireAdmin, async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    const kind = String(req.query.kind || '').trim();
    const limit = Math.max(1, Math.min(500, Number(req.query.limit) || 300));
    const data = await readData();
    const profiles = data.providerProfiles || {};
    const catalog = data.masterCatalog || {};

    if (['users', 'providers', 'clients', 'admins'].includes(kind)) {
      const users = await readUsers();
      const roleFor = { providers: 'provider', clients: 'client', admins: 'admin' }[kind];
      const cardsByOwner = new Map();
      for (const l of activeLocations(data.mockLocations)) {
        if (l.providerId) cardsByOwner.set(l.providerId, (cardsByOwner.get(l.providerId) || 0) + 1);
      }
      const rows = users
        .filter((u) => !roleFor || u.role === roleFor)
        .map((u) => ({
          id: u.id,
          name: profiles[u.id]?.companyName || analyticsEvents.maskLogin(u.login),
          login: analyticsEvents.maskLogin(u.login),
          role: u.role,
          createdAt: u.createdAt || profiles[u.id]?.createdAt || u.telegramLinkedAt || null,
          telegram: Boolean(u.telegramId),
          google: Boolean(u.googleId),
          apple: Boolean(u.appleId),
          email: Boolean(u.email),
          cards: cardsByOwner.get(u.id) || 0,
        }))
        .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
      return res.json({ ok: true, kind, total: rows.length, rows: rows.slice(0, limit) });
    }

    if (['locations', 'claimed', 'unclaimed', 'photos', 'prices', 'views'].includes(kind)) {
      const clicksRes = await fetchCatalogClicksMap().catch(() => ({ clicks: {} }));
      const clicks = clicksRes.clicks || {};
      let list = activeLocations(data.mockLocations);
      if (kind === 'claimed') list = list.filter((l) => l.providerId);
      if (kind === 'unclaimed') list = list.filter((l) => !l.providerId);
      if (kind === 'photos') list = list.filter((l) => Array.isArray(l.photos) && l.photos.length);
      if (kind === 'prices') list = list.filter((l) => Object.keys(l.prices || {}).length);
      const rows = list
        .map((l) => {
          const cta = locationClickStatsFromMap(clicks, l.id);
          const ctaTotal = Object.values(cta).reduce((a, n) => a + (Number(n) || 0), 0);
          return {
            id: l.id,
            title: l.title || l.id,
            catName: catalog[l.cat]?.name || l.cat || '',
            address: l.address || '',
            views: Number(l.views) || 0,
            photos: Array.isArray(l.photos) ? l.photos.length : 0,
            prices: Object.keys(l.prices || {}).length,
            ownerName: l.providerId ? profiles[l.providerId]?.companyName || 'є власник' : '',
            claimedAt: l.claimedAt || null,
            call: cta.call || 0,
            ctaTotal,
          };
        })
        .sort((a, b) => b.views - a.views || b.ctaTotal - a.ctaTotal || a.title.localeCompare(b.title));
      return res.json({ ok: true, kind, total: rows.length, rows: rows.slice(0, limit) });
    }

    if (['pro', 'trial', 'subscriptions'].includes(kind)) {
      const overview = await billing.adminOverview(profiles);
      let subs = overview.subscriptions || [];
      if (kind === 'pro') subs = subs.filter((s) => s.activePaid);
      if (kind === 'trial') subs = subs.filter((s) => s.entitlements?.inTrial && !s.activePaid);
      const rows = subs.map((s) => ({
        id: s.userId,
        name: s.companyName || analyticsEvents.maskLogin(s.login) || s.userId,
        activePaid: Boolean(s.activePaid),
        inTrial: Boolean(s.entitlements?.inTrial),
        paidUntil: s.paidUntil || null,
        lastPaidAt: s.lastPaidAt || null,
        lastAmount: s.lastAmount ?? null,
        trialStartedAt: s.trialStartedAt || null,
      }));
      return res.json({ ok: true, kind, total: rows.length, rows: rows.slice(0, limit) });
    }

    res.status(400).json({ error: 'Невідомий kind' });
  } catch (err) {
    console.error('[admin analytics list]', err);
    res.status(500).json({ error: 'Не вдалося завантажити список' });
  }
});

app.post('/api/search-ai', searchRateLimit, async (req, res) => {
  try {
    const text = req.body?.text?.trim();
    if (!text) {
      return res.status(400).json({ error: 'Вкажіть текст запиту' });
    }

    const data = await readData();
    const catalog = taxonomy.mergeCatalog(data.masterCatalog);
    const parsed = await parseVoiceSearch(text, catalog, {
      geminiApiKey: GEMINI_API_KEY || undefined,
    });
    const visibleLocations = publicLocations(data.mockLocations);
    const result = relaxUnpricedService(parsed, visibleLocations, catalog);
    const visibleCount = countSearchMatches(visibleLocations, catalog, {
      category: result.category,
      subcategory: result.subcategory,
      service: result.service,
      area: result.area,
    });

    if (req.body?.deferSearchLog !== true) {
      const built = analyticsEvents.buildSearchMeta({
        query: text,
        source: 'ai',
        resultCount: req.body?.result_count ?? req.body?.resultCount ?? visibleCount,
        matched: Boolean(result.category || result.areaOnly),
        engine: result.source === 'gemini' ? 'gemini' : 'catalog',
        service: result.service,
        subcategory: result.subcategory,
        area: result.area,
        router: result.router,
      });
      if (countsPublicKpi(req)) {
        analytics
          .trackSearch({
            query: built.meta.q,
            source: 'ai',
            matched: built.meta.matched,
            resultCount: built.resultCount,
            path: req.body?.path,
            role: getSessionUser(req)?.role,
          })
          .catch(() => {});
      }
      await analyticsEvents.logEvent(req, {
        type: 'search',
        meta: built.meta,
        resultCount: built.resultCount,
        ...attributionArgs(req),
      });
    }

    if (!result.category && !result.areaOnly) {
      return res.status(404).json({
        error: 'Не вдалося визначити категорію. Спробуйте інший запит.',
        query: text,
        source: result.source,
        area: result.area || null,
        router: result.router || null,
      });
    }

    res.set('Cache-Control', 'no-store');
    res.json({
      ok: true,
      category: result.category,
      subcategory: result.subcategory,
      service: result.service,
      source: result.source,
      confidence: result.confidence,
      query: text,
      suggestions: (Array.isArray(result.suggestions) ? result.suggestions : []).map((item) => {
        if (!item || typeof item !== 'object') return item;
        const copy = { ...item };
        delete copy.exact;
        return copy;
      }),
      gemini: Boolean(GEMINI_API_KEY),
      area: result.area || null,
      areaOnly: Boolean(result.areaOnly),
      router: result.router || (result.source === 'gemini' ? 'gemini' : 'local'),
      result_count: visibleCount,
      note: result.note || null,
      relaxedService: result.relaxedService || null,
    });
  } catch (err) {
    console.error('[POST /api/search-ai]', err);
    res.status(500).json({ error: 'Помилка AI-пошуку' });
  }
});

app.get('/api/admin/overview', requireAuth, requireAdmin, async (req, res) => {
  try {
    const [data, users, orders] = await Promise.all([readData(), readUsers(), readOrders()]);

    const locByProvider = new Map();
    activeLocations(data.mockLocations).forEach((loc) => {
      if (!loc.providerId) return;
      if (!locByProvider.has(loc.providerId)) locByProvider.set(loc.providerId, []);
      locByProvider.get(loc.providerId).push(loc);
    });

    const providers = users
      .filter((u) => u.role === 'provider')
      .map((u) => {
        const locs = locByProvider.get(u.id) || [];
        const views = locs.reduce((sum, l) => sum + (Number(l.views) || 0), 0);
        const servicesCount = locs.reduce(
          (sum, l) => sum + Object.keys(l.prices || {}).length,
          0
        );
        const ordersCount = orders.filter((o) => o.providerId === u.id).length;
        return {
          id: u.id,
          login: u.login,
          phone: u.phone || data.providerProfiles[u.id]?.phone || '',
          email: u.email || null,
          companyName: data.providerProfiles[u.id]?.companyName || '—',
          locationsCount: locs.length,
          servicesCount,
          views,
          ordersCount,
          hasPassword: Boolean(u.passwordHash),
          telegramLinked: Boolean(u.telegramId),
          createdAt: u.createdAt || data.providerProfiles[u.id]?.createdAt || u.telegramLinkedAt || null,
          imported: locs.some((l) => isImportedLocation(l)),
          cats: [...new Set(locs.map((l) => l.cat).filter(Boolean))],
          subcats: [
            ...new Set(locs.flatMap((l) => (Array.isArray(l.subcats) ? l.subcats : []))),
          ],
          serviceCategories: data.providerProfiles[u.id]?.serviceCategories || [],
          serviceSubcategories: data.providerProfiles[u.id]?.serviceSubcategories || [],
        };
      });

    const clients = users
      .filter((u) => u.role === 'client')
      .map((u) => ({
        id: u.id,
        login: u.login,
        phone: u.phone || null,
        email: u.email || null,
        hasPassword: Boolean(u.passwordHash),
        telegramLinked: Boolean(u.telegramId),
        createdAt: u.createdAt || u.telegramLinkedAt || null,
      }));

    const admins = users
      .filter((u) => u.role === 'admin')
      .map((u) => ({
        id: u.id,
        login: u.login,
        phone: u.phone || null,
        email: u.email || null,
        hasPassword: Boolean(u.passwordHash),
        createdAt: u.createdAt || null,
      }));

    const locations = activeLocations(data.mockLocations).map((loc) => ({
      id: loc.id,
      title: loc.title,
      providerId: loc.providerId,
      cat: loc.cat,
      subcats: Array.isArray(loc.subcats) ? loc.subcats : [],
      address: loc.address,
      openStatus: loc.openStatus,
      servicesCount: Object.keys(loc.prices || {}).length,
      views: Number(loc.views) || 0,
      rating: loc.rating || 0,
      reviewsCount: loc.reviewsCount || 0,
      phone: loc.phone || '',
      importSource: loc.importSource || null,
      imported: isImportedLocation(loc),
    }));

    const trash = trashedLocations(data.mockLocations).map((loc) => ({
      id: loc.id,
      title: loc.title,
      cat: loc.cat,
      address: loc.address || '',
      importSource: loc.importSource || null,
      imported: isImportedLocation(loc),
      deletedAt: loc.deletedAt,
      deletedReason: loc.deletedReason || '',
    }));

    let supportOpenCount = 0;
    let reportsOpenCount = 0;
    let claimRequestsPendingCount = 0;
    try {
      supportOpenCount = await supportTickets.countOpenTickets();
    } catch (err) {
      console.warn('[overview] support count skip:', err.message);
    }
    try {
      reportsOpenCount = await reportsMod.countOpenReports();
    } catch (err) {
      console.warn('[overview] reports count skip:', err.message);
    }
    try {
      const listed = await claimRequests.listClaimRequests({ status: 'pending_review' });
      if (listed.ok) claimRequestsPendingCount = listed.pendingCount || listed.requests.length;
    } catch (err) {
      console.warn('[overview] claim requests count skip:', err.message);
    }

    res.json({
      providers,
      clients,
      admins,
      usersTotal: users.length,
      locations,
      trash,
      trashCount: trash.length,
      importedCount: locations.filter((l) => l.imported).length,
      catalogCategories: Object.keys(data.masterCatalog).length,
      ordersTotal: orders.length,
      supportOpenCount,
      reportsOpenCount,
      claimRequestsPendingCount,
      importCities: CITY_PRESETS,
      importCategories: Object.keys(CATEGORY_OSM_FILTERS),
      googlePlacesConfigured: Boolean(
        process.env.GOOGLE_PLACES_API_KEY || process.env.GOOGLE_MAPS_API_KEY
      ),
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Помилка завантаження панелі' });
  }
});

app.get('/api/admin/providers/:userId', requireAuth, requireAdmin, async (req, res) => {
  try {
    const userId = String(req.params.userId || '').trim();
    const [data, users, orders] = await Promise.all([readData(), readUsers(), readOrders()]);
    const user = users.find((u) => u.id === userId && u.role === 'provider');
    if (!user) return res.status(404).json({ error: 'Провайдера не знайдено' });

    const profile = data.providerProfiles[userId] || {};
    const locations = data.mockLocations.filter((l) => l.providerId === userId);
    const providerOrders = orders.filter((o) => o.providerId === userId);
    const views = locations.reduce((sum, l) => sum + (Number(l.views) || 0), 0);
    const services = [];
    locations.forEach((loc) => {
      Object.entries(loc.prices || {}).forEach(([name, price]) => {
        services.push({ locationId: loc.id, locationTitle: loc.title, name, price });
      });
    });

    res.json({
      id: user.id,
      login: user.login,
      role: user.role,
      phone: user.phone || profile.phone || null,
      email: user.email || null,
      hasPassword: Boolean(user.passwordHash),
      telegramLinked: Boolean(user.telegramId),
      telegramId: user.telegramId || null,
      companyName: profile.companyName || '—',
      serviceCategories: profile.serviceCategories || [],
      serviceSubcategories: profile.serviceSubcategories || [],
      customSubcategories: profile.customSubcategories || [],
      stats: {
        locationsCount: locations.length,
        servicesCount: services.length,
        views,
        ordersCount: providerOrders.length,
        reviewsCount: locations.reduce((s, l) => s + (Number(l.reviewsCount) || 0), 0),
      },
      locations: locations.map((loc) => ({
        id: loc.id,
        title: loc.title,
        address: loc.address,
        cat: loc.cat,
        phone: loc.phone,
        openStatus: loc.openStatus,
        views: Number(loc.views) || 0,
        rating: loc.rating || 0,
        reviewsCount: loc.reviewsCount || 0,
        servicesCount: Object.keys(loc.prices || {}).length,
        prices: loc.prices || {},
        subcats: loc.subcats || [],
        lat: Number.isFinite(Number(loc.lat)) ? Number(loc.lat) : null,
        lng: Number.isFinite(Number(loc.lng)) ? Number(loc.lng) : null,
      })),
      services,
      recentOrders: providerOrders.slice(-20).reverse(),
    });
  } catch (err) {
    console.error('[GET /api/admin/providers/:userId]', err);
    res.status(500).json({ error: 'Не вдалося завантажити провайдера' });
  }
});

app.get('/api/admin/users/:userId', requireAuth, requireAdmin, async (req, res) => {
  try {
    const userId = String(req.params.userId || '').trim();
    const [data, users, orders] = await Promise.all([readData(), readUsers(), readOrders()]);
    const user = users.find((u) => u.id === userId);
    if (!user) return res.status(404).json({ error: 'Користувача не знайдено' });

    const profile = data.providerProfiles[userId] || null;
    const userOrders = orders.filter(
      (o) => o.clientId === userId || o.providerId === userId || o.userId === userId
    );
    const locations = (data.mockLocations || [])
      .filter((l) => l.providerId === userId && !isLocationTrashed(l))
      .map((l) => ({
        id: l.id,
        title: l.title || '',
        address: l.address || '',
        cat: l.cat || '',
        phone: l.phone || '',
        views: Number(l.views) || 0,
        servicesCount: Object.keys(l.prices || {}).length,
        rating: Number(l.rating) || 0,
        imported: Boolean(l.importMeta || l.imported),
        lat: Number.isFinite(Number(l.lat)) ? Number(l.lat) : null,
        lng: Number.isFinite(Number(l.lng)) ? Number(l.lng) : null,
      }));

    res.json({
      id: user.id,
      login: user.login,
      role: user.role,
      phone: user.phone || null,
      email: user.email || null,
      hasPassword: Boolean(user.passwordHash),
      telegramLinked: Boolean(user.telegramId),
      telegramId: user.telegramId || null,
      createdAt: user.createdAt || profile?.createdAt || user.telegramLinkedAt || null,
      profile,
      ordersCount: userOrders.length,
      recentOrders: userOrders.slice(-20).reverse(),
      locationsCount: locations.length,
      locations,
    });
  } catch (err) {
    console.error('[GET /api/admin/users/:userId]', err);
    res.status(500).json({ error: 'Не вдалося завантажити користувача' });
  }
});

app.delete('/api/admin/users/:userId', requireAuth, requireAdmin, async (req, res) => {
  try {
    const session = getSessionUser(req);
    const userId = String(req.params.userId || '').trim();
    if (!userId) return res.status(400).json({ error: 'Невірний id' });
    if (session?.id === userId) {
      return res.status(400).json({ error: 'Не можна видалити власний акаунт' });
    }

    const users = await readUsers();
    const target = users.find((u) => u.id === userId);
    if (!target) return res.status(404).json({ error: 'Користувача не знайдено' });

    if (target.role === 'admin') {
      const adminsLeft = users.filter((u) => u.role === 'admin' && u.id !== userId).length;
      if (adminsLeft < 1) {
        return res.status(400).json({ error: 'Не можна видалити останнього суперадміна' });
      }
    }

    const removeLocations = req.body?.removeLocations !== false;
    const data = await readData();
    let removedLocations = 0;
    if (removeLocations) {
      const before = (data.mockLocations || []).length;
      data.mockLocations = (data.mockLocations || []).filter((l) => l.providerId !== userId);
      removedLocations = before - data.mockLocations.length;
    } else {
      for (const loc of data.mockLocations || []) {
        if (loc.providerId === userId) loc.providerId = null;
      }
    }
    if (data.providerProfiles?.[userId]) delete data.providerProfiles[userId];

    const { error: deleteError } = await supabaseClient.from(USERS_TABLE).delete().eq('id', userId);
    if (deleteError) {
      console.error('[admin delete user]', deleteError);
      return res.status(500).json({ error: 'Помилка видалення користувача' });
    }

    await writeData(data);
    res.json({
      ok: true,
      removedLocations,
      login: target.login,
      role: target.role,
    });
  } catch (err) {
    console.error('[DELETE /api/admin/users/:userId]', err);
    res.status(500).json({ error: 'Помилка видалення користувача' });
  }
});

app.get('/api/admin/locations/:id/detail', requireAuth, requireAdmin, async (req, res) => {
  try {
    const id = String(req.params.id || '').trim();
    const [data, users, orders, clicksRes] = await Promise.all([
      readData(),
      readUsers(),
      readOrders(),
      fetchCatalogClicksMap().catch(() => ({ ok: false, clicks: {} })),
    ]);
    const loc = data.mockLocations.find((l) => l.id === id);
    if (!loc) return res.status(404).json({ error: 'Локацію не знайдено' });

    const provider = loc.providerId ? users.find((u) => u.id === loc.providerId) : null;
    const profile = loc.providerId ? data.providerProfiles[loc.providerId] : null;
    const views = Number(loc.views) || 0;
    const clickStats = locationClickStatsFromMap(clicksRes.clicks || {}, id);
    const ctaTotal = Object.values(clickStats).reduce((s, n) => s + (Number(n) || 0), 0);

    res.json({
      ...loc,
      views,
      clickStats,
      clickMeta: {
        labels: LOCATION_CLICK_LABELS,
        icons: LOCATION_CLICK_ICONS,
        types: LOCATION_CLICK_TYPES,
      },
      engagement: {
        views,
        ctaTotal,
        callRate: views > 0 ? Math.round((clickStats.call / views) * 1000) / 10 : 0,
        directionsRate:
          views > 0 ? Math.round((clickStats.directions / views) * 1000) / 10 : 0,
      },
      provider: provider
        ? {
            id: provider.id,
            login: provider.login,
            companyName: profile?.companyName || '—',
            phone: provider.phone || profile?.phone || null,
          }
        : null,
      ordersCount: orders.filter((o) => o.locationId === id).length,
      catalogCategoryName: data.masterCatalog?.[loc.cat]?.name || loc.cat,
      catalogSubcategoryNames: (Array.isArray(loc.subcats) ? loc.subcats : []).map((subKey) => ({
        key: subKey,
        name: data.masterCatalog?.[loc.cat]?.subcats?.[subKey]?.name || subKey,
      })),
    });
  } catch (err) {
    console.error('[GET /api/admin/locations/:id/detail]', err);
    res.status(500).json({ error: 'Не вдалося завантажити локацію' });
  }
});

app.post('/api/admin/users/:userId/password', requireAuth, requireAdmin, async (req, res) => {
  try {
    const userId = String(req.params.userId || '').trim();
    const newPassword = String(req.body?.password || req.body?.newPassword || '');
    if (newPassword.length < 6) {
      return res.status(400).json({ error: 'Пароль має містити щонайменше 6 символів' });
    }

    const passwordHash = await bcrypt.hash(newPassword, BCRYPT_ROUNDS);
    const { error } = await supabaseClient
      .from(USERS_TABLE)
      .update({ passwordHash })
      .eq('id', userId);

    if (error) {
      console.error('[admin set password]', error.message);
      return res.status(503).json({ error: 'Не вдалося оновити пароль' });
    }
    res.json({ ok: true });
  } catch (err) {
    console.error('[POST /api/admin/users/:userId/password]', err);
    res.status(500).json({ error: 'Помилка оновлення пароля' });
  }
});

app.post('/api/admin/users/:userId/make-provider', requireAuth, requireAdmin, async (req, res) => {
  try {
    const userId = String(req.params.userId || '').trim();
    const companyName = String(req.body?.companyName || '').trim();
    const users = await readUsers();
    const user = users.find((u) => u.id === userId);
    if (!user) return res.status(404).json({ error: 'Користувача не знайдено' });
    if (user.role === 'admin') {
      return res.status(400).json({ error: 'Не можна змінити роль суперадміна' });
    }
    if (user.role === 'provider') {
      return res.status(400).json({ error: 'Це вже майстер' });
    }
    const name = companyName || user.login;
    if (name.length < 2) {
      return res.status(400).json({ error: 'Вкажіть назву компанії (мін. 2 символи)' });
    }

    const { error } = await supabaseClient.from(USERS_TABLE).update({ role: 'provider' }).eq('id', userId);
    if (error) {
      console.error('[make-provider] users.role', error.message);
      return res.status(500).json({ error: 'Не вдалося змінити роль у базі' });
    }

    const data = await readData();
    const existing = data.providerProfiles[userId] || {};
    const profile = {
      ...existing,
      companyName: name,
      phone: existing.phone || user.phone || '',
      serviceCategories: Array.isArray(existing.serviceCategories) ? existing.serviceCategories : [],
      serviceSubcategories: Array.isArray(existing.serviceSubcategories)
        ? existing.serviceSubcategories
        : [],
      customSubcategories: Array.isArray(existing.customSubcategories)
        ? existing.customSubcategories
        : [],
      createdAt: existing.createdAt || new Date().toISOString(),
    };
    data.providerProfiles[userId] = profile;
    const saved = await upsertProviderProfile(userId, profile);
    if (!saved?.ok && !saved?.missing) {
      console.warn('[make-provider] profile', saved?.error?.message || saved?.error);
    }
    invalidateReadDataCache();
    try {
      await fsPromises.writeFile(DATA_FILE, JSON.stringify(ensureDataShape(data), null, 2), 'utf8');
    } catch (e) {
      console.warn('[make-provider] local skip:', e.message);
    }

    res.json({ ok: true, role: 'provider', companyName: name });
  } catch (err) {
    console.error('[POST /api/admin/users/:userId/make-provider]', err);
    res.status(500).json({ error: 'Не вдалося зробити майстром' });
  }
});

app.post('/api/locations/:id/view', analyticsRateLimit, async (req, res) => {
  try {
    const id = String(req.params.id || '').trim();
    // Existence from the slim cache is fine. Never upsert that projection —
    // toDbRow would blank photos/reviews/schedule. Views get a column update only.
    let loc = (await readPublicData()).mockLocations.find((l) => String(l.id) === id);
    if (!loc) loc = await readLocationDetail(id);
    if (!loc) return res.status(404).json({ error: 'not_found' });
    const publicKpi = countsPublicKpi(req);
    let views = Number(loc.views) || 0;
    await Promise.all([
      publicKpi
        ? incrementLocationViews(id).then((sync) => {
            if (!sync.ok) console.warn('[view] increment:', sync.error?.message || sync.error);
            else {
              views = sync.views;
              locationDetailCache.delete(id);
            }
          })
        : Promise.resolve(),
      analyticsEvents.logEvent(req, { type: 'view', locationId: id, location: loc, ...attributionArgs(req) }),
    ]);
    if (publicKpi) analytics.bumpTotal('locationOpens').catch(() => {});
    res.json({ ok: true, views });
  } catch (err) {
    console.error('[POST /api/locations/:id/view]', err);
    res.status(500).json({ error: 'view_failed' });
  }
});

const LOCATION_CLICK_TOTAL_FIELD = {
  call: 'callClicks',
  directions: 'directionsClicks',
  share: 'shareClicks',
  dive: 'diveClicks',
  map_focus: 'mapFocusClicks',
  favorite: 'favorites',
  order: 'orders',
  claim: 'claims',
  report: 'reports',
};

app.post('/api/locations/:id/click', analyticsRateLimit, async (req, res) => {
  try {
    const id = String(req.params.id || '').trim();
    const type = String(req.body?.type || req.query?.type || '').trim().toLowerCase();
    if (!id) return res.status(400).json({ error: 'location id required' });
    const logOnlyClick = type === 'claim_cta_click';
    if (!LOCATION_CLICK_TYPES.includes(type) && !logOnlyClick) {
      return res.status(400).json({
        error: 'Невірний тип кліку',
        allowed: [...LOCATION_CLICK_TYPES, 'claim_cta_click'],
      });
    }

    let loc = (await readPublicData()).mockLocations.find(
      (l) => String(l.id) === id && !isLocationTrashed(l)
    );
    if (!loc) {
      const full = await readLocationDetail(id);
      if (full && !isLocationTrashed(full)) loc = full;
    }
    if (!loc) return res.status(404).json({ error: 'Локацію не знайдено' });

    const clickKey = logOnlyClick ? null : locationClickKey(id, type);
    const meta = {};
    if (type === 'claim') meta.stage = 'click';
    if (type === 'chat') meta.channel = 'telegram';
    const reportReason = analyticsEvents.normalizeReportReason(req.body?.reason);
    if (type === 'report' && reportReason) meta.reason = reportReason;
    // The call/chat row is the ads denominator. Record it even if the counter table is down.
    await analyticsEvents.logEvent(req, { type, locationId: id, location: loc, meta, ...attributionArgs(req) });
    if (logOnlyClick) {
      return res.json({ ok: true, type, locationId: id });
    }
    if (!countsPublicKpi(req)) {
      return res.json({ ok: true, type, locationId: id, skippedKpi: true });
    }
    const result = await incrementCatalogClick(clickKey);
    if (!result.ok) {
      if (result.missing) {
        return res.status(503).json({
          ok: false,
          error: 'Таблиця catalog_clicks відсутня — виконайте міграції 011/015',
        });
      }
      return res.status(500).json({ error: result.error?.message || 'Не вдалося записати клік' });
    }

    const totalField = LOCATION_CLICK_TOTAL_FIELD[type];
    if (totalField) analytics.bumpTotal(totalField).catch(() => {});

    res.json({
      ok: true,
      type,
      locationId: id,
      clicks: result.clicks,
    });
  } catch (err) {
    console.error('[POST /api/locations/:id/click]', err);
    res.status(500).json({ error: 'click_failed' });
  }
});

app.post('/api/locations/:id/reviews', requireAuth, requireClient, async (req, res) => {
  try {
    const id = String(req.params.id || '').trim();
    const text = String(req.body?.text || '').trim().slice(0, 1000);
    const rating = Math.max(1, Math.min(5, Number(req.body?.rating) || 5));
    if (text.length < 3) {
      return res.status(400).json({ error: 'Напишіть трохи довший відгук' });
    }
    const user = getSessionUser(req);
    const data = await readData();
    const loc = findLocation(data, id);
    if (!loc) return res.status(404).json({ error: 'Локацію не знайдено' });

    const today = new Date();
    const formattedDate = `${String(today.getDate()).padStart(2, '0')}.${String(today.getMonth() + 1).padStart(2, '0')}.${today.getFullYear()}`;
    if (!Array.isArray(loc.reviews)) loc.reviews = [];
    const review = {
      id: crypto.randomUUID(),
      text,
      rating,
      date: formattedDate,
      userId: user.id,
      userLogin: user.login || '',
      createdAt: today.toISOString(),
    };
    loc.reviews.unshift(review);
    loc.reviews = loc.reviews.slice(0, 40);
    const savedReview = await insertLocationReview(review, loc.id);
    if (!savedReview.ok && !savedReview.skipped) {
      console.warn('[reviews] table:', savedReview.error?.message || savedReview.error);
    }
    const total = loc.reviews.reduce((sum, r) => sum + (Number(r.rating) || 0), 0);
    loc.reviewsCount = loc.reviews.length;
    loc.rating = Math.round((total / loc.reviewsCount) * 10) / 10;
    await persistLocationsPatch(data, [loc]);
    res.status(201).json({
      ok: true,
      review,
      rating: loc.rating,
      reviewsCount: loc.reviewsCount,
      reviews: loc.reviews,
    });
  } catch (err) {
    console.error('[reviews]', err);
    res.status(500).json({ error: 'Не вдалося зберегти відгук' });
  }
});

const STALE_PHONE_REASON = 'stale_phone';
const STALE_PHONE_DEDUPE_MS = 15 * 60 * 1000;
const stalePhoneRecent = new Map();

function rememberStalePhone(key) {
  if (!key) return;
  const now = Date.now();
  stalePhoneRecent.set(key, now);
  if (stalePhoneRecent.size > 5000) {
    for (const [stored, at] of stalePhoneRecent) {
      if (now - at >= STALE_PHONE_DEDUPE_MS) stalePhoneRecent.delete(stored);
    }
  }
}

function stalePhoneSeen(key) {
  if (!key) return false;
  const prev = stalePhoneRecent.get(key);
  return Boolean(prev && Date.now() - prev < STALE_PHONE_DEDUPE_MS);
}

function requireAuthUnlessStalePhone(req, res, next) {
  if (String(req.body?.reason || '').trim() === STALE_PHONE_REASON) return next();
  return requireAuth(req, res, next);
}

app.post('/api/reports', requireAuthUnlessStalePhone, supportRateLimit, async (req, res) => {
  let staleKey = '';
  try {
    const reason = String(req.body?.reason || '').trim().slice(0, 40);
    const user = getSessionUser(req);
    const stalePhone = reason === STALE_PHONE_REASON;
    if (!stalePhone && !user) {
      return res.status(401).json({ error: 'Потрібен вхід у систему' });
    }
    const locationId = String(req.body?.locationId || '').trim().slice(0, 200);
    let locationTitle = '';
    if (stalePhone && !locationId) {
      return res.status(400).json({ error: 'Не вказано картку' });
    }
    if (locationId) {
      const data = await readData();
      const loc = findLocation(data, locationId);
      if (stalePhone && (!loc || isLocationTrashed(loc))) {
        return res.status(404).json({ error: 'Локацію не знайдено' });
      }
      locationTitle = loc?.title || '';
    }
    if (stalePhone) {
      const sessionHash = analyticsEvents.hashSessionId(req.body?.sid);
      staleKey = analyticsEvents.stalePhoneDedupeKey(sessionHash, locationId);
      if (stalePhoneSeen(staleKey) || (await analyticsEvents.hasRecentStalePhone(sessionHash, locationId))) {
        if (staleKey) rememberStalePhone(staleKey);
        staleKey = '';
        return res.json({ ok: true, duplicate: true });
      }
      rememberStalePhone(staleKey);
    }
    let message = req.body?.message;
    if (stalePhone && String(message || '').trim().length < 5) {
      message = 'Номер на картці неактуальний';
    }
    const report = await reportsMod.createReport({
      user: user || null,
      locationId,
      locationTitle,
      reason,
      message,
      contact: req.body?.contact,
      page: req.body?.page,
    });
    const analyticsReason = analyticsEvents.normalizeReportReason(reason);
    if (countsPublicKpi(req)) {
      analytics.bumpTotal('reports').catch(() => {});
      if (locationId) incrementCatalogClick(locationClickKey(locationId, 'report')).catch(() => {});
    }
    await analyticsEvents.logEvent(req, {
      type: 'report',
      locationId: locationId || null,
      meta: analyticsReason ? { reason: analyticsReason } : null,
      ...attributionArgs(req),
    });
    opsMonitor.notifyAdminNewReport(report).catch((err) => console.warn('[ops] report email', err.message));
    res.status(201).json({ ok: true, report });
  } catch (err) {
    if (staleKey) stalePhoneRecent.delete(staleKey);
    clientError(res, 400, err, 'Не вдалося надіслати скаргу');
  }
});

/** Public site bug / feedback — login not required */
app.post('/api/feedback', supportRateLimit, async (req, res) => {
  try {
    const user = getSessionUser(req);
    const message = String(req.body?.message || '').trim();
    if (message.length < 5) {
      return res.status(400).json({ error: 'Опишіть проблему детальніше (мін. 5 символів)' });
    }
    const report = await reportsMod.createReport({
      user: user || null,
      locationId: '',
      locationTitle: 'Помилка сайту',
      reason: 'site_bug',
      message,
      contact: req.body?.contact,
      page: req.body?.page || req.headers.referer || '',
    });
    try {
      await analytics.bumpTotal('supportTickets');
    } catch (_) {}
    await analyticsEvents.logEvent(req, { type: 'support', user: user || null });
    opsMonitor.notifyAdminNewReport(report).catch((err) => console.warn('[ops] feedback email', err.message));
    res.status(201).json({ ok: true, report });
  } catch (err) {
    clientError(res, 400, err, 'Не вдалося надіслати повідомлення');
  }
});

function headerValue(req, name) {
  const raw = req.headers?.[name];
  if (Array.isArray(raw)) return String(raw[0] || '');
  return String(raw || '');
}

/** Vercel sends `Authorization: Bearer <CRON_SECRET>` on the cron request. */
function bearerFromAuthorization(header) {
  const match = /^\s*Bearer\s+(\S+)\s*$/i.exec(String(header || ''));
  return match ? match[1] : '';
}

function secretEquals(provided, secret) {
  const a = Buffer.from(String(provided || ''));
  const b = Buffer.from(String(secret || ''));
  if (!secret || a.length === 0 || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function opsCronAuthorized(req) {
  const cronSecret = String(process.env.CRON_SECRET || '').trim();
  const secret = cronSecret || String(process.env.OPS_CRON_SECRET || '').trim();
  const bearer = bearerFromAuthorization(headerValue(req, 'authorization'));
  const querySecret = String(req.query?.secret || '').trim();
  if (secret && (secretEquals(bearer, secret) || secretEquals(querySecret, secret))) return true;
  // No CRON_SECRET in this deployment: keep the previous Vercel cron header so the
  // morning job is not a daily 401. When the secret is set, only the bearer matches.
  if (!cronSecret && headerValue(req, 'x-vercel-cron') === '1') {
    console.warn('CRON_SECRET not set, falling back to x-vercel-cron header');
    return true;
  }
  if (!IS_VERCEL && process.env.NODE_ENV !== 'production') return true;
  return false;
}

/** Vercel Cron (GET) and Schedules (POST by default): health digest + daily rollup. */
async function handleOpsHourly(req, res) {
  try {
    if (!opsCronAuthorized(req)) {
      const hasAuthorization = Boolean(headerValue(req, 'authorization'));
      console.warn(`[ops hourly] unauthorized method=${req.method} hasAuthorization=${hasAuthorization}`);
      return res.status(401).json({ error: 'Unauthorized' });
    }
    let analyticsRollup = { skipped: true };
    try {
      // Yesterday (Europe/Kyiv) plus the two previous closed days, before the digest,
      // so a slow email does not skip the tables. Each day is a replace, so a repeat is safe.
      analyticsRollup = await analyticsRollups.runCronStep({ budgetMs: analyticsRollups.ROLLUP_BUDGET_MS });
    } catch (rollupErr) {
      console.error('[ops hourly] analytics rollup', rollupErr && rollupErr.message ? rollupErr.message : rollupErr);
      analyticsRollup = { ok: false, error: rollupErr && rollupErr.message ? rollupErr.message : 'rollup failed' };
    }
    if (!analyticsRollup || analyticsRollup.ok === false) {
      console.error(
        '[ops hourly] analytics rollup failed',
        JSON.stringify({
          day: analyticsRollup && analyticsRollup.day,
          days: analyticsRollup && analyticsRollup.days,
          errors: analyticsRollup && analyticsRollup.errors,
          missing: Boolean(analyticsRollup && analyticsRollup.missing),
        })
      );
    } else {
      console.log(
        '[ops hourly] analytics rollup',
        JSON.stringify({
          day: analyticsRollup.day,
          days: analyticsRollup.days,
          rolled: (analyticsRollup.rolled || []).map((row) => row.day),
          elapsedMs: analyticsRollup.elapsedMs,
        })
      );
    }
    const result = await opsMonitor.runHourlyDigest();
    const rollupFailed = !analyticsRollup || analyticsRollup.ok === false;
    const status = rollupFailed ? 500 : 200;
    const egress = egressBudget.status();
    console.log(
      `[egress] ${egress.day} ${Math.round(egress.bytes / (1024 * 1024))} МБ із ${Math.round(egress.limitBytes / (1024 * 1024))} МБ`
    );
    res.status(status).json({
      ...result,
      analyticsRollup,
      egress,
      ok: !rollupFailed && result?.ok !== false,
    });
  } catch (err) {
    console.error('[ops hourly]', err && err.message ? err.message : err);
    clientError(res, 500, err, 'Не вдалося виконати перевірку');
  }
}

app.get('/api/ops/hourly', handleOpsHourly);
app.post('/api/ops/hourly', handleOpsHourly);

app.get('/api/ops/health', async (req, res) => {
  try {
    const health = await opsMonitor.runHealthChecks();
    res.json({ ok: true, ...health });
  } catch (err) {
    clientError(res, 500, err, 'Сталася помилка. Спробуйте ще раз.');
  }
});

app.get('/api/admin/reports', requireAuth, requireAdmin, async (req, res) => {
  try {
    const reports = await reportsMod.listReports();
    res.json({
      ok: true,
      reports,
      openCount: reports.filter((r) => r.status === 'new' || r.status === 'reviewing').length,
    });
  } catch (err) {
    res.status(500).json({ error: 'Не вдалося завантажити скарги' });
  }
});

app.patch('/api/admin/reports/:id', requireAuth, requireAdmin, async (req, res) => {
  try {
    const report = await reportsMod.updateReport(req.params.id, {
      status: req.body?.status,
      adminNote: req.body?.adminNote,
    });
    res.json({ ok: true, report });
  } catch (err) {
    const status = /не знайдено/i.test(err.message || '') ? 404 : 400;
    clientError(res, status, err, 'Помилка');
  }
});

app.get('/api/billing/config', (req, res) => {
  res.json({
    ok: true,
    monoJarUrl: billing.MONO_JAR_URL,
    priceUah: billing.SUBSCRIPTION_PRICE_UAH,
    trialDays: billing.TRIAL_DAYS,
    freeMaxPrices: billing.FREE_MAX_PRICES,
    freeMaxPhotos: billing.FREE_MAX_PHOTOS,
    paidMaxPhotos: billing.PAID_MAX_PHOTOS,
  });
});

app.get('/api/billing/entitlements', requireAuth, async (req, res) => {
  try {
    const user = getSessionUser(req);
    const data = await readData();
    const profile = data.providerProfiles?.[user.id] || null;
    const entitlements = await billing.getEntitlementsForUser(user, profile);
    res.json({ ok: true, entitlements });
  } catch (err) {
    console.error('[billing entitlements]', err);
    res.status(500).json({ error: 'Не вдалося завантажити підписку' });
  }
});

app.post('/api/billing/click', requireAuth, async (req, res) => {
  try {
    const user = getSessionUser(req);
    const type = String(req.body?.type || 'donate').toLowerCase();
    if (type !== 'donate' && type !== 'subscribe') {
      return res.status(400).json({ error: 'Невірний тип кліку' });
    }
    const data = await readData();
    const profile = data.providerProfiles?.[user.id] || null;
    const result = await billing.trackClick({
      user,
      type,
      meta: {
        companyName: profile?.companyName || '',
        trialStartedAt: profile?.createdAt || null,
      },
    });
    analytics.bumpTotal(type === 'subscribe' ? 'subscribeClicks' : 'donateClicks').catch(() => {});
    await analyticsEvents.logEvent(req, { type, user });
    res.json({ ok: true, ...result });
  } catch (err) {
    console.error('[billing click]', err);
    clientError(res, 500, err, 'Не вдалося зафіксувати клік');
  }
});

app.get('/api/admin/billing', requireAuth, requireAdmin, async (req, res) => {
  try {
    const data = await readData();
    const overview = await billing.adminOverview(data.providerProfiles || {});
    res.json({ ok: true, ...overview });
  } catch (err) {
    console.error('[admin billing]', err);
    res.status(500).json({ error: 'Не вдалося завантажити білінг' });
  }
});

app.post('/api/admin/billing/mark-paid', requireAuth, requireAdmin, async (req, res) => {
  try {
    const admin = getSessionUser(req);
    const userId = String(req.body?.userId || '').trim();
    if (!userId) return res.status(400).json({ error: 'Вкажіть userId' });
    const users = await readUsers();
    const target = users.find((u) => u.id === userId);
    const data = await readData();
    const profile = data.providerProfiles?.[userId] || null;
    const result = await billing.markPaid({
      userId,
      login: target?.login || req.body?.login || '',
      companyName: profile?.companyName || '',
      amount: req.body?.amount,
      months: req.body?.months,
      note: req.body?.note,
      trialStartedAt: profile?.createdAt || null,
      adminLogin: admin.login || '',
    });
    res.json({ ok: true, ...result });
  } catch (err) {
    console.error('[admin mark-paid]', err);
    clientError(res, 400, err, 'Помилка');
  }
});

app.post('/api/admin/billing/settings', requireAuth, requireAdmin, async (req, res) => {
  try {
    const admin = getSessionUser(req);
    if (typeof req.body?.limitsEnabled !== 'boolean') {
      return res.status(400).json({ error: 'Передайте limitsEnabled: true|false' });
    }
    const result = await billing.setLimitsEnabled(req.body.limitsEnabled, {
      adminLogin: admin.login || '',
    });
    res.json({ ok: true, ...result });
  } catch (err) {
    console.error('[admin billing settings]', err);
    clientError(res, 400, err, 'Помилка збереження налаштувань');
  }
});

app.post('/api/admin/import-places', requireAuth, requireAdmin, async (req, res) => {
  try {
    const source = String(req.body?.source || 'osm').toLowerCase();
    const city = req.body?.city || 'kotsyubynske';
    const category = req.body?.category || 'beauty';
    const dryRun = Boolean(req.body?.dryRun);
    const selectedIds = Array.isArray(req.body?.selectedIds)
      ? req.body.selectedIds.map(String)
      : null;
    const providedLocations = Array.isArray(req.body?.locations) ? req.body.locations : null;

    let incoming = [];
    let meta = {};

    if (providedLocations && providedLocations.length && !dryRun) {
      incoming = providedLocations
        .filter((l) => l && l.title && Number.isFinite(Number(l.lat)) && Number.isFinite(Number(l.lng)))
        .map((l) => ({
          ...l,
          lat: Number(l.lat),
          lng: Number(l.lng),
          cat: l.cat || category,
          providerId: null,
          importSource: l.importSource || source,
        }));
      meta = { source, locations: incoming };
    } else if (source === 'osm') {
      meta = await fetchOsmPlaces({ city, category });
      incoming = meta.locations;
    } else if (source === 'places' || source === 'google') {
      meta = await fetchGooglePlaces({ city, category });
      incoming = meta.locations;
    } else {
      return res.status(400).json({
        error: 'Підтримуються source: osm | places',
      });
    }

    if (selectedIds && selectedIds.length && !providedLocations) {
      const allow = new Set(selectedIds);
      incoming = incoming.filter((l) => allow.has(l.id));
    }

    const data = await readData();
    const active = activeLocations(data.mockLocations);
    const trash = trashedLocations(data.mockLocations);
    const merged = mergeLocations(active, incoming, adminMergeOptions(req));

    if (!dryRun) {
      data.mockLocations = [...merged.locations, ...trash];
      await writeData(data);
    }

    const preview = incoming.map((l) => ({
      id: l.id,
      title: l.title,
      phone: l.phone || '',
      address: l.address || '',
      lat: l.lat,
      lng: l.lng,
      rating: l.rating || 0,
      cat: l.cat || category,
      text: l.text || '',
      openStatus: l.openStatus || 'open',
      importSource: l.importSource || meta.source || source,
      willAdd: merged.added.includes(l.id),
      willSkip: Boolean(merged.skipped.find((s) => s.id === l.id)),
      screening: screeningFromMerge(merged, l.id),
    }));

    res.json({
      ok: true,
      dryRun,
      source: meta.source || source,
      city: resolveCity(city),
      category,
      found: incoming.length,
      added: merged.added.length,
      skipped: merged.skipped.length,
      skippedDetails: merged.skipped.slice(0, 50),
      flagged: merged.flagged,
      total: dryRun ? active.length : merged.locations.length,
      candidates: preview,
      preview: preview.slice(0, 20),
    });
  } catch (err) {
    console.error('[POST /api/admin/import-places]', err);
    clientError(res, 500, err, 'Помилка імпорту');
  }
});

/** Admin-only: scan a drawn map region → filter by Mapfix catalog (Gemini) → preview/confirm. */
app.post('/api/admin/import-city-gemini', requireAuth, requireAdmin, async (req, res) => {
  try {
    const cityName = String(req.body?.city || '').trim();
    const dryRun = req.body?.dryRun !== false;
    const providedLocations = Array.isArray(req.body?.locations) ? req.body.locations : null;
    const maxPerQuery = Math.min(15, Math.max(3, Number(req.body?.maxPerQuery) || 10));
    const maxCandidates = Math.min(120, Math.max(10, Number(req.body?.maxCandidates) || 80));
    const bounds = req.body?.bounds && typeof req.body.bounds === 'object' ? req.body.bounds : null;
    const hasBounds = Boolean(
      bounds &&
        Number.isFinite(Number(bounds.south)) &&
        Number.isFinite(Number(bounds.west)) &&
        Number.isFinite(Number(bounds.north)) &&
        Number.isFinite(Number(bounds.east))
    );

    if (!hasBounds && !cityName && !(providedLocations && providedLocations.length && !dryRun)) {
      return res.status(400).json({ error: 'Виділіть область на карті' });
    }

    const data = await readData();
    const catalog = data.masterCatalog || {};
    if (!Object.keys(catalog).length) {
      return res.status(503).json({ error: 'Каталог Mapfix порожній' });
    }

    let incoming = [];
    let scanMeta = null;

    if (providedLocations && providedLocations.length && !dryRun) {
      incoming = providedLocations
        .filter((l) => l && l.title && Number.isFinite(Number(l.lat)) && Number.isFinite(Number(l.lng)))
        .filter((l) => catalog[l.cat]?.subcats && (l.subcats || []).some((s) => catalog[l.cat].subcats[s]))
        .map((l) => {
          const subKey = Array.isArray(l.subcats)
            ? l.subcats.find((s) => catalog[l.cat]?.subcats?.[s])
            : '';
          const serviceNames = Array.isArray(l.services)
            ? l.services
            : Object.keys(l.prices || {});
          const prices = pricesFromCatalogServices(catalog, l.cat, subKey, serviceNames);
          return {
            ...l,
            lat: Number(l.lat),
            lng: Number(l.lng),
            providerId: null,
            importSource: l.importSource || 'region_gemini',
            subcats: subKey ? [subKey] : [],
            prices,
          };
        })
        .filter((l) => l.subcats.length > 0);
    } else {
      if (!GEMINI_API_KEY && !process.env.GOOGLE_PLACES_API_KEY && !process.env.GOOGLE_MAPS_API_KEY) {
        console.warn('[import-city-gemini] No GEMINI/Places keys — OSM + local catalog match');
      }
      const scanArgs = {
        masterCatalog: catalog,
        classifyPlacesForImport,
        geminiApiKey: GEMINI_API_KEY || undefined,
        placesApiKey: process.env.GOOGLE_PLACES_API_KEY || process.env.GOOGLE_MAPS_API_KEY || undefined,
        maxPerQuery,
        maxCandidates,
      };
      scanMeta = hasBounds
        ? await buildRegionImportCandidates({ ...scanArgs, bounds })
        : await buildCityImportCandidates({ ...scanArgs, cityName });
      incoming = scanMeta.locations;
    }

    const active = activeLocations(data.mockLocations);
    const trash = trashedLocations(data.mockLocations);
    const merged = mergeLocations(active, incoming, adminMergeOptions(req));

    if (!dryRun) {
      if (!incoming.length) {
        return res.status(400).json({ error: 'Немає точок для імпорту після фільтра каталогу' });
      }
      data.mockLocations = [...merged.locations, ...trash];
      const created = merged.locations.filter((l) => merged.added.includes(l.id));
      await persistLocationsPatch(
        data,
        created.length ? created : withoutScreened(incoming, merged.skipped)
      );
    }

    const preview = incoming.map((l) => {
      const cat = catalog[l.cat];
      const subKey = (l.subcats || [])[0];
      const services = Object.keys(l.prices || {});
      return {
        id: l.id,
        title: l.title,
        phone: l.phone || '',
        address: l.address || '',
        lat: l.lat,
        lng: l.lng,
        rating: l.rating || 0,
        cat: l.cat,
        subcats: l.subcats || [],
        services,
        categoryName: cat?.name || l.cat,
        subcategoryName: subKey && cat?.subcats?.[subKey] ? cat.subcats[subKey].name : subKey || '',
        text: l.text || '',
        openStatus: l.openStatus || 'open',
        importSource: l.importSource || 'region_gemini',
        willAdd: merged.added.includes(l.id),
        willSkip: Boolean(merged.skipped.find((s) => s.id === l.id)),
        screening: screeningFromMerge(merged, l.id),
        _location: l,
      };
    });

    res.json({
      ok: true,
      dryRun,
      city: scanMeta?.city || { name: cityName || 'Виділена область' },
      region: scanMeta?.region || bounds || null,
      source: scanMeta?.source || 'confirm',
      scanned: scanMeta?.scanned ?? incoming.length,
      rejected: scanMeta?.rejected ?? 0,
      matched: scanMeta?.matched ?? incoming.length,
      queryCount: scanMeta?.queryCount ?? 0,
      found: incoming.length,
      added: merged.added.length,
      skipped: merged.skipped.length,
      skippedDetails: merged.skipped.slice(0, 50),
      flagged: merged.flagged,
      geminiConfigured: Boolean(GEMINI_API_KEY),
      placesConfigured: Boolean(process.env.GOOGLE_PLACES_API_KEY || process.env.GOOGLE_MAPS_API_KEY),
      candidates: preview,
      catalogOptions: Object.entries(catalog).map(([key, cat]) => ({
        key,
        name: cat.name || key,
        subcats: Object.entries(cat.subcats || {}).map(([sk, sub]) => ({
          key: sk,
          name: sub.name || sk,
          services: (sub.items || [])
            .filter((item) => item?.name)
            .map((item) => ({ name: item.name, price: item.price || '' })),
        })),
      })),
    });
  } catch (err) {
    console.error('[POST /api/admin/import-city-gemini]', err);
    clientError(res, 500, err, 'Помилка імпорту області');
  }
});

mountPlacesV2Admin(app, {
  requireAuth,
  requireAdmin,
  readData,
  persistLocationsPatch,
});

app.post('/api/admin/locations/refresh-google-reviews', requireAuth, requireAdmin, async (req, res) => {
  try {
    const key = process.env.GOOGLE_PLACES_API_KEY || process.env.GOOGLE_MAPS_API_KEY;
    if (!key) {
      return res.status(503).json({ error: 'Не задано GOOGLE_PLACES_API_KEY' });
    }
    const limit = Math.min(20, Math.max(1, Number(req.body?.limit) || 8));
    const force = Boolean(req.body?.force);
    const ids = Array.isArray(req.body?.ids)
      ? req.body.ids.map((id) => String(id || '').trim()).filter(Boolean)
      : null;
    const data = await readData();
    const pool = activeLocations(data.mockLocations).filter((loc) => {
      if (ids && ids.length && !ids.includes(loc.id)) return false;
      return force || locationNeedsGoogleReviews(loc);
    });
    const batch = pool.slice(0, limit);
    const remaining = Math.max(0, pool.length - batch.length);
    const updated = [];
    const skipped = [];
    const errors = [];
    for (const loc of batch) {
      const result = await enrichLocationGoogleReviews(loc, { apiKey: key, force });
      if (result.ok && !result.skipped) {
        updated.push({
          id: loc.id,
          title: loc.title,
          reviewCount: result.reviewCount,
          reviewsCount: loc.reviewsCount || 0,
        });
      } else if (result.error) {
        errors.push({ id: loc.id, title: loc.title, error: result.error });
      } else {
        skipped.push({ id: loc.id, title: loc.title, reason: result.reason || 'skip' });
      }
      await new Promise((resolve) => setTimeout(resolve, 120));
    }
    if (updated.length) {
      const changed = batch.filter((loc) => updated.some((u) => u.id === loc.id));
      await persistLocationsPatch(data, changed);
    }
    res.json({
      ok: true,
      queued: pool.length,
      processed: batch.length,
      updated: updated.length,
      skipped: skipped.length,
      failed: errors.length,
      remaining,
      items: updated,
      skippedItems: skipped.slice(0, 20),
      errors: errors.slice(0, 20),
      note: 'Google Places віддає до 5 текстів відгуків на заклад — так само, як при імпорті з посилання.',
    });
  } catch (err) {
    console.error('[refresh-google-reviews]', err);
    clientError(res, 500, err, 'Не вдалося підтягнути відгуки');
  }
});

function telegramCatalogOptions(catalog) {
  return Object.entries(catalog || {}).map(([key, cat]) => ({
    key,
    name: cat.name || key,
    subcats: Object.entries(cat.subcats || {}).map(([sk, sub]) => ({
      key: sk,
      name: sub.name || sk,
      services: (sub.items || [])
        .filter((item) => item?.name)
        .map((item) => ({ name: item.name, price: item.price || '' })),
    })),
  }));
}

function previewTelegramCandidate(loc, catalog, merged) {
  const cat = catalog[loc.cat];
  const subKey = (loc.subcats || [])[0];
  const skipped = (merged.skipped || []).find((s) => s.id === loc.id);
  const needsCoords = !Number.isFinite(Number(loc.lat)) || !Number.isFinite(Number(loc.lng));
  return {
    id: loc.id,
    title: loc.title,
    phone: loc.phone || '',
    address: loc.address || '',
    lat: loc.lat,
    lng: loc.lng,
    rating: loc.rating || 0,
    cat: loc.cat,
    subcats: loc.subcats || [],
    categoryName: cat?.name || loc.cat,
    subcategoryName: subKey && cat?.subcats?.[subKey] ? cat.subcats[subKey].name : subKey || '',
    services: loc.matchedServices || Object.keys(loc.prices || {}),
    prices: loc.prices || {},
    text: loc.text || '',
    openStatus: loc.openStatus || 'open',
    importSource: loc.importSource || 'telegram_ads',
    telegramUsername: loc.importMeta?.telegramUsername || '',
    needsCoords,
    willAdd: !needsCoords && merged.added.includes(loc.id),
    willSkip: Boolean(skipped),
    skipReason: skipped?.reason || (needsCoords ? 'no_coords' : ''),
    _location: loc,
  };
}

app.get('/api/admin/import-telegram-ads/inbox', requireAuth, requireAdmin, async (req, res) => {
  try {
    const items = await listGroupAdsInbox();
    res.json({
      ok: true,
      count: items.length,
      items,
      bot: getTelegramStatus(),
    });
  } catch (err) {
    console.error('[GET /api/admin/import-telegram-ads/inbox]', err);
    clientError(res, 500, err, 'Не вдалося прочитати чергу бота');
  }
});

app.delete('/api/admin/import-telegram-ads/inbox', requireAuth, requireAdmin, async (req, res) => {
  try {
    await clearGroupAdsInbox();
    res.json({ ok: true, count: 0 });
  } catch (err) {
    console.error('[DELETE /api/admin/import-telegram-ads/inbox]', err);
    clientError(res, 500, err, 'Не вдалося очистити чергу');
  }
});

/** Admin-only: parse Telegram ads / JSON export → Gemini catalog match → preview/confirm. */
app.post('/api/admin/import-telegram-ads', requireAuth, requireAdmin, async (req, res) => {
  try {
    const dryRun = req.body?.dryRun !== false;
    const providedLocations = Array.isArray(req.body?.locations) ? req.body.locations : null;
    const fromInbox = Boolean(req.body?.fromInbox);

    const data = await readData();
    const catalog = data.masterCatalog || {};
    if (!Object.keys(catalog).length) {
      return res.status(503).json({ error: 'Каталог Mapfix порожній' });
    }

    let incoming = [];
    let scanMeta = null;
    let parsedCount = 0;

    if (providedLocations && providedLocations.length && !dryRun) {
      incoming = sanitizeTelegramLocationsForWrite(providedLocations, catalog);
    } else {
      let ads = [];
      if (fromInbox) {
        ads = parseTelegramAdsPayload({ messages: await listGroupAdsInbox() });
      } else {
        ads = parseTelegramAdsPayload({
          text: req.body?.text,
          messages: req.body?.messages,
        });
      }
      parsedCount = ads.length;
      if (!ads.length) {
        return res.status(400).json({
          error: fromInbox
            ? 'Черга бота порожня. Додайте бота в групу (адмін, Privacy Mode вимкнено) або вставте оголошення вручну.'
            : 'Не знайдено оголошень. Вставте текст (розділяйте порожнім рядком) або JSON-експорт Telegram Desktop.',
        });
      }
      scanMeta = await buildTelegramImportCandidates({
        ads,
        masterCatalog: catalog,
        geminiApiKey: GEMINI_API_KEY || undefined,
      });
      incoming = scanMeta.locations;
    }

    const active = activeLocations(data.mockLocations);
    const trash = trashedLocations(data.mockLocations);
    const ready = incoming.filter(
      (l) => Number.isFinite(Number(l.lat)) && Number.isFinite(Number(l.lng))
    );
    const merged = mergeLocations(active, ready, adminMergeOptions(req));

    if (!dryRun) {
      if (!ready.length) {
        return res.status(400).json({
          error: 'Немає точок із координатами. Вкажіть широту/довготу в списку перевірки.',
        });
      }
      data.mockLocations = [...merged.locations, ...trash];
      const created = merged.locations.filter((l) => merged.added.includes(l.id));
      await persistLocationsPatch(
        data,
        created.length ? created : withoutScreened(ready, merged.skipped)
      );
    }

    const preview = incoming.map((l) => previewTelegramCandidate(l, catalog, merged));

    res.json({
      ok: true,
      dryRun,
      source: scanMeta ? 'telegram_ads' : 'confirm',
      scanned: scanMeta?.scanned ?? parsedCount ?? incoming.length,
      rejected: scanMeta?.rejected ?? 0,
      matched: scanMeta?.matched ?? incoming.length,
      found: incoming.length,
      added: merged.added.length,
      skipped: merged.skipped.length,
      skippedDetails: merged.skipped.slice(0, 50),
      flagged: merged.flagged,
      missingCoords: preview.filter((p) => p.needsCoords).length,
      geminiConfigured: Boolean(GEMINI_API_KEY),
      bot: getTelegramStatus(),
      candidates: preview,
      catalogOptions: telegramCatalogOptions(catalog),
    });
  } catch (err) {
    console.error('[POST /api/admin/import-telegram-ads]', err);
    clientError(res, 500, err, 'Помилка імпорту з Telegram');
  }
});

async function handleGoogleMapsUrlImport(req, res, { adminImport = false } = {}) {
  try {
    const user = getSessionUser(req);
    const url = String(req.body?.url || '').trim();
    const dryRun = req.body?.dryRun !== false;
    if (!url) {
      return res.status(400).json({ error: 'Вставте посилання Google Maps (maps.app.goo.gl / maps.google.com)' });
    }

    const { place, resolved } = await importPlaceFromGoogleMapsUrl({ url });
    const data = await readData();
    const ai = await suggestCatalogForPlace(place, data.masterCatalog, {
      geminiApiKey: GEMINI_API_KEY || undefined,
    });

    const category =
      String(req.body?.category || '').trim() ||
      ai.category ||
      'home';
    const bodySubs = Array.isArray(req.body?.subcategories)
      ? req.body.subcategories
      : Array.isArray(req.body?.subcats)
        ? req.body.subcats
        : null;
    const subcategory =
      String(req.body?.subcategory || '').trim() ||
      (bodySubs && bodySubs[0] ? String(bodySubs[0]).trim() : '') ||
      ai.subcategory ||
      '';
    const subcategories = [
      ...new Set(
        (bodySubs && bodySubs.length
          ? bodySubs
          : subcategory
            ? [subcategory]
            : ai.subcategory
              ? [ai.subcategory]
              : []
        )
          .map((s) => String(s || '').trim())
          .filter(Boolean)
      ),
    ].filter((key) => Boolean(data.masterCatalog?.[category]?.subcats?.[key]));

    if (!data.masterCatalog?.[category]) {
      return res.status(400).json({
        error: `Категорію «${category}» не знайдено в каталозі. Оберіть вручну.`,
        place,
        ai,
      });
    }

    const loc = googlePlaceToLocation(place, {
      providerId: adminImport ? null : user.id,
      cat: category,
      subcategories,
      subcategory: subcategories[0] || undefined,
    });
    loc.importMeta = {
      ...(loc.importMeta || {}),
      sourceUrl: url,
      resolvedUrl: resolved.finalUrl,
      aiCategory: ai.category,
      aiSubcategory: ai.subcategory,
      aiSource: ai.source,
      importedBy: user.id,
      dataSource: place.dataSource,
    };

    const active = activeLocations(data.mockLocations);
    const trash = trashedLocations(data.mockLocations);
    const merged = mergeLocations(active, [loc], {
      updateExisting: false,
      screening: adminImport ? 'strict' : 'block',
      allowReview: Boolean(req.body?.allowScreeningReview) && adminImport,
    });

    const subcategoryNames = subcategories.map((key) => ({
      key,
      name: data.masterCatalog[category]?.subcats?.[key]?.name || key,
    }));

    if (!dryRun) {
      if (!merged.added.length) {
        return res.status(409).json({
          error: skippedPointMessage(merged.skipped),
          skipped: merged.skipped,
          place,
          ai,
          location: loc,
        });
      }
      const created = merged.locations.find((l) => l.id === merged.added[0]);
      data.mockLocations = [...merged.locations, ...trash];
      await persistLocationsPatch(data, [created]);
      return res.status(201).json({
        ok: true,
        dryRun: false,
        added: 1,
        location: created,
        place,
        ai,
        category,
        subcategory: subcategories[0] || null,
        subcategories,
        subcategoryNames,
        categoryName: data.masterCatalog[category]?.name || category,
        dataSource: place.dataSource,
        isPartial: place.dataSource !== 'google_places_api',
        subcategoryName: subcategoryNames[0]?.name || null,
      });
    }

    res.json({
      ok: true,
      dryRun: true,
      willAdd: merged.added.length > 0,
      willSkip: merged.skipped.length > 0,
      skipped: merged.skipped,
      place,
      location: loc,
      ai,
      category,
      subcategory: subcategories[0] || null,
      subcategories,
      subcategoryNames,
      categoryName: data.masterCatalog[category]?.name || category,
      dataSource: place.dataSource,
      isPartial: place.dataSource !== 'google_places_api',
      subcategoryName: subcategoryNames[0]?.name || null,
      catalogOptions: Object.entries(data.masterCatalog || {}).map(([key, cat]) => ({
        key,
        name: cat.name,
        subcats: Object.entries(cat.subcats || {}).map(([sk, sub]) => ({
          key: sk,
          name: sub.name,
        })),
      })),
    });
  } catch (err) {
    console.error('[POST /api/import-google-maps-url]', err);
    clientError(res, 400, err, 'Помилка імпорту з Google Maps');
  }
}

app.post('/api/import-google-maps-url', requireAuth, (req, res) =>
  handleGoogleMapsUrlImport(req, res)
);

app.post('/api/admin/import-google-maps-url', requireAuth, requireAdmin, (req, res) =>
  handleGoogleMapsUrlImport(req, res, { adminImport: true })
);

app.post('/api/admin/locations/trash', requireAuth, requireAdmin, async (req, res) => {
  try {
    const reason = String(req.body?.reason || 'admin_trash').slice(0, 120);
    const filter = {
      onlyActive: true,
      onlyImported: Boolean(req.body?.onlyImported),
      cat: req.body?.cat ? String(req.body.cat) : '',
      subcategory: req.body?.subcategory ? String(req.body.subcategory) : '',
      ids: Array.isArray(req.body?.ids) ? req.body.ids.map(String) : [],
    };

    const data = await readData();
    const now = new Date().toISOString();
    const changed = [];
    for (const loc of data.mockLocations) {
      if (!locationMatchesBulkFilter(loc, filter)) continue;
      // If ids empty and no cat/imported flag — refuse full wipe without confirm flag
      if (!filter.ids.length && !filter.cat && !filter.onlyImported && !req.body?.all) {
        continue;
      }
      loc.deletedAt = now;
      loc.deletedReason = reason;
      changed.push(loc);
    }

    if (!changed.length) {
      return res.status(400).json({
        error: 'Немає точок для переміщення в кошик. Уточніть фільтр (категорія / імпорт / ids).',
      });
    }

    await persistLocationsPatch(data, changed);
    res.json({
      ok: true,
      trashed: changed.length,
      ids: changed.map((l) => l.id),
      remainingActive: activeLocations(data.mockLocations).length,
      trashCount: trashedLocations(data.mockLocations).length,
    });
  } catch (err) {
    console.error('[POST /api/admin/locations/trash]', err);
    clientError(res, 500, err, 'Помилка кошика');
  }
});

app.post('/api/admin/locations/restore', requireAuth, requireAdmin, async (req, res) => {
  try {
    const filter = {
      onlyTrashed: true,
      onlyImported: Boolean(req.body?.onlyImported),
      cat: req.body?.cat ? String(req.body.cat) : '',
      subcategory: req.body?.subcategory ? String(req.body.subcategory) : '',
      ids: Array.isArray(req.body?.ids) ? req.body.ids.map(String) : [],
      all: Boolean(req.body?.all),
    };
    const data = await readData();
    const changed = [];
    for (const loc of data.mockLocations) {
      if (!locationMatchesBulkFilter(loc, filter)) continue;
      if (!filter.ids.length && !filter.cat && !filter.onlyImported && !filter.all) continue;
      loc.deletedAt = null;
      loc.deletedReason = null;
      changed.push(loc);
    }
    if (!changed.length) {
      return res.status(400).json({ error: 'Немає точок для відновлення' });
    }
    await persistLocationsPatch(data, changed);
    res.json({
      ok: true,
      restored: changed.length,
      remainingTrash: trashedLocations(data.mockLocations).length,
    });
  } catch (err) {
    console.error('[POST /api/admin/locations/restore]', err);
    clientError(res, 500, err, 'Помилка відновлення');
  }
});

app.post('/api/admin/locations/purge', requireAuth, requireAdmin, async (req, res) => {
  try {
    const filter = {
      onlyTrashed: true,
      onlyImported: Boolean(req.body?.onlyImported),
      cat: req.body?.cat ? String(req.body.cat) : '',
      subcategory: req.body?.subcategory ? String(req.body.subcategory) : '',
      ids: Array.isArray(req.body?.ids) ? req.body.ids.map(String) : [],
      all: Boolean(req.body?.all),
    };
    const data = await readData();
    const toDelete = data.mockLocations.filter((loc) => {
      if (!locationMatchesBulkFilter(loc, filter)) return false;
      if (!filter.ids.length && !filter.cat && !filter.onlyImported && !filter.all) return false;
      return true;
    });
    if (!toDelete.length) {
      return res.status(400).json({ error: 'Немає точок для остаточного видалення' });
    }
    const ids = new Set(toDelete.map((l) => l.id));
    data.mockLocations = data.mockLocations.filter((l) => !ids.has(l.id));
    try {
      await fsPromises.writeFile(DATA_FILE, JSON.stringify(ensureDataShape(data), null, 2), 'utf8');
    } catch (e) {
      console.warn('[purge] local skip:', e.message);
    }
    await deleteLocationsFromSupabase([...ids]);
    res.json({
      ok: true,
      purged: toDelete.length,
      remainingTrash: trashedLocations(data.mockLocations).length,
      remainingActive: activeLocations(data.mockLocations).length,
    });
  } catch (err) {
    console.error('[POST /api/admin/locations/purge]', err);
    clientError(res, 500, err, 'Помилка очищення');
  }
});

app.post('/api/admin/sync-locations-supabase', requireAuth, requireAdmin, async (req, res) => {
  try {
    const data = await readData();
    const sync = await syncAllLocationsToSupabase(data.mockLocations);
    if (!sync.ok) {
      return res.status(503).json({
        ok: false,
        error: sync.error?.message || 'Не вдалося синхронізувати. Виконайте міграцію 004_locations_table.sql',
      });
    }
    res.json({ ok: true, count: sync.count });
  } catch (err) {
    console.error('[POST /api/admin/sync-locations-supabase]', err);
    clientError(res, 500, err, 'Помилка синхронізації');
  }
});

app.delete('/api/admin/locations/:id', requireAuth, requireAdmin, async (req, res) => {
  try {
    const permanent = String(req.query.permanent || req.body?.permanent || '') === '1';
    const data = await readData();
    const idx = data.mockLocations.findIndex((l) => l.id === req.params.id);
    if (idx === -1) return res.status(404).json({ error: 'Локацію не знайдено' });

    if (permanent || isLocationTrashed(data.mockLocations[idx])) {
      const [removed] = data.mockLocations.splice(idx, 1);
      try {
        await fsPromises.writeFile(DATA_FILE, JSON.stringify(ensureDataShape(data), null, 2), 'utf8');
      } catch (e) {
        console.warn('[admin delete] local skip:', e.message);
      }
      await deleteLocationsFromSupabase([removed.id]);
      return res.json({ ok: true, purged: true });
    }

    const loc = data.mockLocations[idx];
    loc.deletedAt = new Date().toISOString();
    loc.deletedReason = 'admin_delete';
    await persistLocationsPatch(data, [loc]);
    res.json({ ok: true, trashed: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Помилка видалення' });
  }
});

app.delete('/api/admin/providers/:userId', requireAuth, requireAdmin, async (req, res) => {
  try {
    const userId = req.params.userId;
    const { data: providerRow, error: findError } = await supabaseClient
      .from(USERS_TABLE)
      .select('id')
      .eq('id', userId)
      .eq('role', 'provider')
      .maybeSingle();
    if (findError) {
      console.error(findError);
      return res.status(500).json({ error: 'Помилка пошуку провайдера' });
    }
    if (!providerRow) return res.status(404).json({ error: 'Провайдера не знайдено' });

    const { error: deleteError } = await supabaseClient
      .from(USERS_TABLE)
      .delete()
      .eq('id', userId);
    if (deleteError) {
      console.error(deleteError);
      return res.status(500).json({ error: 'Помилка видалення провайдера' });
    }

    const data = await readData();
    data.mockLocations = data.mockLocations.filter((l) => l.providerId !== userId);
    delete data.providerProfiles[userId];
    await writeData(data);

    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Помилка видалення провайдера' });
  }
});

app.post('/api/add-item', requireAuth, requireAdmin, async (req, res) => {
  try {
    const category = req.body.category?.trim();
    const subcategory = req.body.subcategory?.trim();
    const service = req.body.service?.trim();
    const price = req.body.price?.trim() || '';

    if (!category || !subcategory || !service) {
      return res.status(400).json({ error: 'Заповніть категорію, підкатегорію та назву послуги' });
    }
    if (price && !isValidPrice(price)) {
      return res.status(400).json({ error: 'Ціна має містити число (наприклад 650 або 650 грн)' });
    }

    const data = await readData();
    const catalog = data.masterCatalog;

    let catKey = Object.keys(catalog).find((k) => catalog[k].name === category);
    if (!catKey) {
      catKey = makeKey(category, Object.keys(catalog));
      catalog[catKey] = {
        name: category,
        icon: firstEmoji(category),
        subcats: {},
      };
    }

    const cat = catalog[catKey];
    let subKey = Object.keys(cat.subcats).find((k) => cat.subcats[k].name === subcategory);
    if (!subKey) {
      subKey = makeKey(subcategory, Object.keys(cat.subcats));
      cat.subcats[subKey] = {
        name: subcategory,
        tags: [service.toLowerCase()],
        items: [],
      };
    }

    const sub = cat.subcats[subKey];
    const existing = sub.items.find((i) => i.name === service);
    const itemPayload = { name: service };
    if (price && isValidPrice(price)) itemPayload.price = formatPrice(price);
    if (existing) {
      if (itemPayload.price) existing.price = itemPayload.price;
      else delete existing.price;
    } else {
      sub.items.push(itemPayload);
    }

    await writeData(data);
    res.json({ ok: true, categoryKey: catKey, subcategoryKey: subKey });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Помилка збереження в data.json' });
  }
});

app.post('/api/admin/catalog/category', requireAuth, requireAdmin, async (req, res) => {
  try {
    const name = String(req.body?.name || '').trim();
    const iconRaw = String(req.body?.icon || '').trim();
    if (name.length < 2) {
      return res.status(400).json({ error: 'Назва категорії має містити щонайменше 2 символи' });
    }

    const data = await readData();
    const catalog = data.masterCatalog || (data.masterCatalog = {});
    const exists = Object.values(catalog).some(
      (c) => String(c.name || '').toLowerCase() === name.toLowerCase()
    );
    if (exists) {
      return res.status(409).json({ error: 'Категорія з такою назвою вже існує' });
    }

    const icon = firstEmoji(iconRaw || name);
    const displayName = icon && !name.startsWith(icon) ? `${icon} ${name}` : name;
    const catKey = makeKey(name, Object.keys(catalog));
    catalog[catKey] = {
      name: displayName,
      icon,
      subcats: {},
    };

    const writeResult = await writeData(data);
    const writeErr = catalogWriteError(writeResult);
    if (writeErr) return res.status(503).json({ error: writeErr });
    res.json({ ok: true, categoryKey: catKey, category: catalog[catKey] });
  } catch (err) {
    console.error('[POST /api/admin/catalog/category]', err);
    res.status(500).json({ error: 'Не вдалося створити категорію' });
  }
});

app.delete('/api/admin/catalog/category/:categoryKey', requireAuth, requireAdmin, async (req, res) => {
  try {
    const categoryKey = String(req.params.categoryKey || '').trim();
    if (!categoryKey) {
      return res.status(400).json({ error: 'Не вказано ключ категорії' });
    }

    const data = await readData();
    const catalog = data.masterCatalog || {};
    if (!catalog[categoryKey]) {
      return res.status(404).json({ error: 'Категорію не знайдено' });
    }

    delete catalog[categoryKey];
    const writeResult = await writeData(data);
    const writeErr = catalogWriteError(writeResult);
    if (writeErr) return res.status(503).json({ error: writeErr });
    res.json({ ok: true, categoryKey });
  } catch (err) {
    console.error('[DELETE /api/admin/catalog/category]', err);
    res.status(500).json({ error: 'Не вдалося видалити категорію' });
  }
});

app.post('/api/admin/catalog/subcategory', requireAuth, requireAdmin, async (req, res) => {
  try {
    const categoryKey = String(req.body?.categoryKey || '').trim();
    const name = String(req.body?.name || '').trim();
    if (!categoryKey) {
      return res.status(400).json({ error: 'Оберіть категорію' });
    }
    if (name.length < 2) {
      return res.status(400).json({ error: 'Назва підкатегорії має містити щонайменше 2 символи' });
    }

    const data = await readData();
    const catalog = data.masterCatalog || {};
    const cat = catalog[categoryKey];
    if (!cat) {
      return res.status(404).json({ error: 'Категорію не знайдено' });
    }
    if (!cat.subcats || typeof cat.subcats !== 'object') cat.subcats = {};

    const exists = Object.values(cat.subcats).some(
      (s) => String(s.name || '').toLowerCase() === name.toLowerCase()
    );
    if (exists) {
      return res.status(409).json({ error: 'Підкатегорія з такою назвою вже є в цій категорії' });
    }

    const subKey = makeKey(name, Object.keys(cat.subcats));
    cat.subcats[subKey] = {
      name,
      tags: [name.toLowerCase()],
      items: [],
    };

    const writeResult = await writeData(data);
    const writeErr = catalogWriteError(writeResult);
    if (writeErr) return res.status(503).json({ error: writeErr });
    res.json({ ok: true, categoryKey, subcategoryKey: subKey, subcategory: cat.subcats[subKey] });
  } catch (err) {
    console.error('[POST /api/admin/catalog/subcategory]', err);
    res.status(500).json({ error: 'Не вдалося створити підкатегорію' });
  }
});

app.post('/api/admin/catalog/service', requireAuth, requireAdmin, async (req, res) => {
  try {
    const categoryKey = String(req.body?.categoryKey || '').trim();
    const subcategoryKey = String(req.body?.subcategoryKey || '').trim();
    const name = String(req.body?.name || req.body?.service || '').trim();
    const price = String(req.body?.price || '').trim();

    if (!categoryKey || !subcategoryKey) {
      return res.status(400).json({ error: 'Оберіть категорію та підкатегорію' });
    }
    if (name.length < 2) {
      return res.status(400).json({ error: 'Назва послуги має містити щонайменше 2 символи' });
    }
    if (price && !isValidPrice(price)) {
      return res.status(400).json({ error: 'Ціна має містити число (наприклад 650 або 650 грн)' });
    }

    const data = await readData();
    const catalog = data.masterCatalog || {};
    const cat = catalog[categoryKey];
    const sub = cat?.subcats?.[subcategoryKey];
    if (!sub) {
      return res.status(404).json({ error: 'Підкатегорію не знайдено' });
    }
    if (!Array.isArray(sub.items)) sub.items = [];

    const existing = sub.items.find((i) => String(i.name).toLowerCase() === name.toLowerCase());
    if (existing) {
      if (price) existing.price = formatPrice(price);
      else delete existing.price;
    } else {
      const item = { name };
      if (price) item.price = formatPrice(price);
      sub.items.push(item);
      const tag = name.toLowerCase();
      if (!Array.isArray(sub.tags)) sub.tags = [];
      if (!sub.tags.includes(tag)) sub.tags.push(tag);
    }

    const writeResult = await writeData(data);
    const writeErr = catalogWriteError(writeResult);
    if (writeErr) return res.status(503).json({ error: writeErr });
    res.json({
      ok: true,
      categoryKey,
      subcategoryKey,
      updated: Boolean(existing),
    });
  } catch (err) {
    console.error('[POST /api/admin/catalog/service]', err);
    res.status(500).json({ error: 'Не вдалося додати послугу' });
  }
});

function renameServiceInLocations(data, oldName, newName) {
  if (!oldName || !newName || oldName === newName) return 0;
  let updated = 0;
  for (const loc of data.mockLocations || []) {
    if (!loc?.prices || typeof loc.prices !== 'object') continue;
    if (!Object.prototype.hasOwnProperty.call(loc.prices, oldName)) continue;
    if (!Object.prototype.hasOwnProperty.call(loc.prices, newName)) {
      loc.prices[newName] = loc.prices[oldName];
    }
    delete loc.prices[oldName];
    updated += 1;
  }
  for (const loc of data.mockLocations || []) {
    const customs = Array.isArray(loc.customSubcats) ? loc.customSubcats : [];
    for (const entry of customs) {
      if (!Array.isArray(entry?.services)) continue;
      let changed = false;
      entry.services = entry.services.map((svc) => {
        if (String(svc) === oldName) {
          changed = true;
          return newName;
        }
        return svc;
      });
      if (changed) updated += 1;
    }
  }
  return updated;
}

app.patch('/api/admin/catalog/category', requireAuth, requireAdmin, async (req, res) => {
  try {
    const categoryKey = String(req.body?.categoryKey || '').trim();
    const name = String(req.body?.name || '').trim();
    const iconRaw = req.body?.icon;
    if (!categoryKey) return res.status(400).json({ error: 'Не вказано категорію' });
    if (name.length < 2) {
      return res.status(400).json({ error: 'Назва категорії має містити щонайменше 2 символи' });
    }

    const data = await readData();
    const catalog = data.masterCatalog || {};
    const cat = catalog[categoryKey];
    if (!cat) return res.status(404).json({ error: 'Категорію не знайдено' });

    const dup = Object.entries(catalog).some(
      ([key, c]) => key !== categoryKey && String(c?.name || '').toLowerCase() === name.toLowerCase()
    );
    if (dup) return res.status(409).json({ error: 'Категорія з такою назвою вже існує' });

    cat.name = name;
    if (iconRaw !== undefined) {
      const icon = String(iconRaw || '').trim();
      if (icon) cat.icon = icon;
      else delete cat.icon;
    }

    const writeResult = await writeData(data);
    const writeErr = catalogWriteError(writeResult);
    if (writeErr) return res.status(503).json({ error: writeErr });
    res.json({ ok: true, categoryKey, category: cat });
  } catch (err) {
    console.error('[PATCH /api/admin/catalog/category]', err);
    res.status(500).json({ error: 'Не вдалося перейменувати категорію' });
  }
});

app.patch('/api/admin/catalog/subcategory', requireAuth, requireAdmin, async (req, res) => {
  try {
    const categoryKey = String(req.body?.categoryKey || '').trim();
    const subcategoryKey = String(req.body?.subcategoryKey || '').trim();
    const name = String(req.body?.name || '').trim();
    if (!categoryKey || !subcategoryKey) {
      return res.status(400).json({ error: 'Не вказано категорію або підкатегорію' });
    }
    if (name.length < 2) {
      return res.status(400).json({ error: 'Назва підкатегорії має містити щонайменше 2 символи' });
    }

    const data = await readData();
    const catalog = data.masterCatalog || {};
    const cat = catalog[categoryKey];
    const sub = cat?.subcats?.[subcategoryKey];
    if (!sub) return res.status(404).json({ error: 'Підкатегорію не знайдено' });

    const dup = Object.entries(cat.subcats || {}).some(
      ([key, s]) => key !== subcategoryKey && String(s?.name || '').toLowerCase() === name.toLowerCase()
    );
    if (dup) {
      return res.status(409).json({ error: 'Підкатегорія з такою назвою вже є в цій категорії' });
    }

    sub.name = name;
    if (!Array.isArray(sub.tags)) sub.tags = [];
    const tag = name.toLowerCase();
    if (!sub.tags.includes(tag)) sub.tags.push(tag);

    const writeResult = await writeData(data);
    const writeErr = catalogWriteError(writeResult);
    if (writeErr) return res.status(503).json({ error: writeErr });
    res.json({ ok: true, categoryKey, subcategoryKey, subcategory: sub });
  } catch (err) {
    console.error('[PATCH /api/admin/catalog/subcategory]', err);
    res.status(500).json({ error: 'Не вдалося перейменувати підкатегорію' });
  }
});

app.delete('/api/admin/catalog/subcategory/:categoryKey/:subcategoryKey', requireAuth, requireAdmin, async (req, res) => {
  try {
    const categoryKey = String(req.params.categoryKey || '').trim();
    const subcategoryKey = String(req.params.subcategoryKey || '').trim();
    if (!categoryKey || !subcategoryKey) {
      return res.status(400).json({ error: 'Не вказано категорію або підкатегорію' });
    }

    const data = await readData();
    const catalog = data.masterCatalog || {};
    const cat = catalog[categoryKey];
    if (!cat?.subcats?.[subcategoryKey]) {
      return res.status(404).json({ error: 'Підкатегорію не знайдено' });
    }

    delete cat.subcats[subcategoryKey];
    const writeResult = await writeData(data);
    const writeErr = catalogWriteError(writeResult);
    if (writeErr) return res.status(503).json({ error: writeErr });
    res.json({ ok: true, categoryKey, subcategoryKey });
  } catch (err) {
    console.error('[DELETE /api/admin/catalog/subcategory]', err);
    res.status(500).json({ error: 'Не вдалося видалити підкатегорію' });
  }
});

app.patch('/api/admin/catalog/service', requireAuth, requireAdmin, async (req, res) => {
  try {
    const categoryKey = String(req.body?.categoryKey || '').trim();
    const subcategoryKey = String(req.body?.subcategoryKey || '').trim();
    const oldName = String(req.body?.oldName || req.body?.name || '').trim();
    const newName = String(req.body?.newName || '').trim();
    const price = req.body?.price !== undefined ? String(req.body.price || '').trim() : undefined;

    if (!categoryKey || !subcategoryKey || !oldName) {
      return res.status(400).json({ error: 'Не вказано послугу' });
    }
    if (newName && newName.length < 2) {
      return res.status(400).json({ error: 'Назва послуги має містити щонайменше 2 символи' });
    }
    if (price && !isValidPrice(price)) {
      return res.status(400).json({ error: 'Ціна має містити число (наприклад 650 або 650 грн)' });
    }

    const data = await readData();
    const catalog = data.masterCatalog || {};
    const sub = catalog[categoryKey]?.subcats?.[subcategoryKey];
    if (!sub || !Array.isArray(sub.items)) {
      return res.status(404).json({ error: 'Підкатегорію не знайдено' });
    }

    const item = sub.items.find((i) => String(i?.name || '') === oldName);
    if (!item) return res.status(404).json({ error: 'Послугу не знайдено' });

    const nextName = newName || oldName;
    if (nextName !== oldName) {
      const dup = sub.items.some(
        (i) => i !== item && String(i?.name || '').toLowerCase() === nextName.toLowerCase()
      );
      if (dup) {
        return res.status(409).json({ error: 'Послуга з такою назвою вже є в цій підкатегорії' });
      }
      item.name = nextName;
      renameServiceInLocations(data, oldName, nextName);
      if (!Array.isArray(sub.tags)) sub.tags = [];
      const tag = nextName.toLowerCase();
      if (!sub.tags.includes(tag)) sub.tags.push(tag);
    }

    if (price !== undefined) {
      if (price) item.price = formatPrice(price);
      else delete item.price;
    }

    const writeResult = await writeData(data);
    const writeErr = catalogWriteError(writeResult);
    if (writeErr) return res.status(503).json({ error: writeErr });
    res.json({ ok: true, categoryKey, subcategoryKey, name: item.name, item });
  } catch (err) {
    console.error('[PATCH /api/admin/catalog/service]', err);
    res.status(500).json({ error: 'Не вдалося оновити послугу' });
  }
});

app.delete('/api/admin/catalog/service', requireAuth, requireAdmin, async (req, res) => {
  try {
    const categoryKey = String(req.body?.categoryKey || req.query?.categoryKey || '').trim();
    const subcategoryKey = String(req.body?.subcategoryKey || req.query?.subcategoryKey || '').trim();
    const name = String(req.body?.name || req.query?.name || '').trim();
    if (!categoryKey || !subcategoryKey || !name) {
      return res.status(400).json({ error: 'Не вказано послугу' });
    }

    const data = await readData();
    const catalog = data.masterCatalog || {};
    const sub = catalog[categoryKey]?.subcats?.[subcategoryKey];
    if (!sub || !Array.isArray(sub.items)) {
      return res.status(404).json({ error: 'Підкатегорію не знайдено' });
    }

    const before = sub.items.length;
    sub.items = sub.items.filter((i) => String(i?.name || '') !== name);
    if (sub.items.length === before) {
      return res.status(404).json({ error: 'Послугу не знайдено' });
    }

    const writeResult = await writeData(data);
    const writeErr = catalogWriteError(writeResult);
    if (writeErr) return res.status(503).json({ error: writeErr });
    res.json({ ok: true, categoryKey, subcategoryKey, name });
  } catch (err) {
    console.error('[DELETE /api/admin/catalog/service]', err);
    res.status(500).json({ error: 'Не вдалося видалити послугу' });
  }
});

app.post('/api/admin/catalog/service/move', requireAuth, requireAdmin, async (req, res) => {
  try {
    const fromCategoryKey = String(req.body?.fromCategoryKey || '').trim();
    const fromSubcategoryKey = String(req.body?.fromSubcategoryKey || '').trim();
    const toCategoryKey = String(req.body?.toCategoryKey || '').trim();
    const toSubcategoryKey = String(req.body?.toSubcategoryKey || '').trim();
    const serviceName = String(req.body?.serviceName || req.body?.name || '').trim();

    if (!fromCategoryKey || !fromSubcategoryKey || !toCategoryKey || !toSubcategoryKey || !serviceName) {
      return res.status(400).json({ error: 'Недостатньо даних для переміщення' });
    }
    if (fromCategoryKey === toCategoryKey && fromSubcategoryKey === toSubcategoryKey) {
      return res.json({ ok: true, moved: false });
    }

    const data = await readData();
    const catalog = data.masterCatalog || {};
    const fromSub = catalog[fromCategoryKey]?.subcats?.[fromSubcategoryKey];
    const toSub = catalog[toCategoryKey]?.subcats?.[toSubcategoryKey];
    if (!fromSub || !Array.isArray(fromSub.items)) {
      return res.status(404).json({ error: 'Вихідну підкатегорію не знайдено' });
    }
    if (!toSub) {
      return res.status(404).json({ error: 'Цільову підкатегорію не знайдено' });
    }
    if (!Array.isArray(toSub.items)) toSub.items = [];

    const idx = fromSub.items.findIndex((i) => String(i?.name || '') === serviceName);
    if (idx < 0) return res.status(404).json({ error: 'Послугу не знайдено' });

    const dup = toSub.items.some(
      (i) => String(i?.name || '').toLowerCase() === serviceName.toLowerCase()
    );
    if (dup) {
      return res.status(409).json({ error: 'У цільовій підкатегорії вже є послуга з такою назвою' });
    }

    const [item] = fromSub.items.splice(idx, 1);
    toSub.items.push(item);
    if (!Array.isArray(toSub.tags)) toSub.tags = [];
    const tag = serviceName.toLowerCase();
    if (!toSub.tags.includes(tag)) toSub.tags.push(tag);

    const writeResult = await writeData(data);
    const writeErr = catalogWriteError(writeResult);
    if (writeErr) return res.status(503).json({ error: writeErr });
    res.json({
      ok: true,
      moved: true,
      fromCategoryKey,
      fromSubcategoryKey,
      toCategoryKey,
      toSubcategoryKey,
      serviceName,
    });
  } catch (err) {
    console.error('[POST /api/admin/catalog/service/move]', err);
    res.status(500).json({ error: 'Не вдалося перемістити послугу' });
  }
});

app.post('/api/admin/clear-example-prices', requireAuth, requireAdmin, async (req, res) => {
  try {
    const data = await readData();
    let catalogItemsCleared = 0;
    let locationsCleared = 0;

    for (const cat of Object.values(data.masterCatalog || {})) {
      for (const sub of Object.values(cat?.subcats || {})) {
        if (!Array.isArray(sub.items)) continue;
        for (const item of sub.items) {
          if (item && item.price != null && String(item.price).trim() !== '') {
            delete item.price;
            catalogItemsCleared += 1;
          }
        }
      }
    }

    for (const loc of data.mockLocations || []) {
      if (loc.prices && Object.keys(loc.prices).length) {
        locationsCleared += 1;
      }
      loc.prices = {};
    }

    const writeResult = await writeData(data);
    const writeErr = catalogWriteError(writeResult);
    if (writeErr) return res.status(503).json({ error: writeErr });

    res.json({
      ok: true,
      catalogItemsCleared,
      locationsCleared,
      locationsTotal: (data.mockLocations || []).length,
    });
  } catch (err) {
    console.error('[clear-example-prices]', err);
    res.status(500).json({ error: 'Не вдалося очистити ціни' });
  }
});

app.post('/api/support/tickets', requireAuth, supportRateLimit, async (req, res) => {
  try {
    const user = getSessionUser(req);
    const ticket = await supportTickets.createTicket({
      user,
      subject: req.body?.subject,
      message: req.body?.message,
      photoDataUrls: req.body?.photos || req.body?.photoDataUrls,
    });
    opsMonitor.notifyAdminNewTicket(ticket).catch((err) => console.warn('[ops] ticket email', err.message));
    res.status(201).json({ ok: true, ticket });
  } catch (err) {
    console.error('[support create]', err);
    clientError(res, 400, err, 'Не вдалося надіслати звернення');
  }
});

app.get('/api/support/tickets/mine', requireAuth, async (req, res) => {
  try {
    const user = getSessionUser(req);
    const tickets = await supportTickets.listTicketsForUser(user.id);
    res.json({ ok: true, tickets });
  } catch (err) {
    console.error('[support mine]', err);
    res.status(500).json({ error: 'Не вдалося завантажити звернення' });
  }
});

app.get('/api/admin/support/tickets', requireAuth, requireAdmin, async (req, res) => {
  try {
    const tickets = await supportTickets.listAllTickets();
    res.json({
      ok: true,
      tickets,
      openCount: tickets.filter((t) => t.status === 'new' || t.status === 'in_progress').length,
    });
  } catch (err) {
    console.error('[support admin list]', err);
    res.status(500).json({ error: 'Не вдалося завантажити звернення' });
  }
});

app.patch('/api/admin/support/tickets/:id', requireAuth, requireAdmin, async (req, res) => {
  try {
    const user = getSessionUser(req);
    const { ticket, delivery } = await supportTickets.updateTicketAdmin(req.params.id, {
      status: req.body?.status,
      adminReply: req.body?.adminReply,
      photoDataUrls: req.body?.photos || req.body?.photoDataUrls,
      adminUserId: user.id,
    });
    res.json({ ok: true, ticket, delivery });
  } catch (err) {
    console.error('[support admin update]', err);
    const status = /не знайдено/i.test(err.message || '') ? 404 : 400;
    clientError(res, status, err, 'Не вдалося оновити звернення');
  }
});

app.get('/api/provider/dashboard', requireAuth, rejectClientFromPanel, requireProviderOrAdmin, async (req, res) => {
  try {
    const user = getSessionUser(req);
    const data = await readData();
    const fullUser = (await readUsers()).find((u) => u.id === user.id) || user;
    let telegramId = fullUser.telegramId || null;
    if (fullUser.phone && !telegramId) {
      telegramId = await getTelegramIdForPhone(fullUser.phone);
    }
    const profile =
      data.providerProfiles[user.id] ||
      (user.role === 'admin'
        ? { companyName: 'Адміністратор' }
        : { companyName: 'Моя компанія' });
    const accountPhone = fullUser.phone || profile.phone || '';
    if (!profile.phone && accountPhone) profile.phone = accountPhone;
    const locations = data.mockLocations.filter((l) => l.providerId === user.id && !isLocationTrashed(l));
    const orders = await readOrders();
    const myOrders = orders.filter((o) => o.providerId === user.id);
    const views = locations.reduce((sum, l) => sum + (Number(l.views) || 0), 0);
    const reviewsCount = locations.reduce((sum, l) => sum + (Number(l.reviewsCount) || 0), 0);
    const servicesCount = locations.reduce((sum, l) => sum + Object.keys(l.prices || {}).length, 0);
    const photosCount = locations.reduce(
      (sum, l) => sum + (Array.isArray(l.photos) ? l.photos.length : 0),
      0
    );

    const checklist = {
      companyName: Boolean(String(profile.companyName || '').trim() && profile.companyName !== 'Моя компанія'),
      phone: Boolean(accountPhone),
      telegram: Boolean(telegramId),
      hasLocation: locations.length > 0,
      hasPrices: servicesCount > 0,
      hasPhotos: photosCount > 0,
      hasDescription: locations.some((l) => String(l.text || '').trim().length >= 20),
    };
    const checklistDone = Object.values(checklist).filter(Boolean).length;
    const checklistTotal = Object.keys(checklist).length;

    const entitlements = await billing.getEntitlementsForUser(user, {
      ...profile,
      createdAt: profile.createdAt || null,
    });

    res.json({
      profile,
      locations: locations.map((l) => ({ ...l, completeness: cardCompleteness(l) })),
      masterCatalog: data.masterCatalog,
      account: {
        phone: accountPhone,
        telegramLinked: Boolean(telegramId),
        telegramLinkedAt: fullUser.telegramLinkedAt || null,
        verified: Boolean(telegramId && accountPhone),
      },
      stats: {
        locationsCount: locations.length,
        servicesCount,
        views,
        reviewsCount,
        ordersCount: myOrders.length,
        ordersOpen: myOrders.filter((o) => o.status === 'Очікує' || o.status === 'В роботі').length,
        photosCount,
      },
      checklist,
      checklistProgress: { done: checklistDone, total: checklistTotal },
      billing: entitlements,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Помилка завантаження кабінету' });
  }
});

app.get('/api/provider/orders', requireAuth, requireProvider, async (req, res) => {
  try {
    const user = getSessionUser(req);
    const [orders, data, users] = await Promise.all([readOrders(), readData(), readUsers()]);
    const mine = orders
      .filter((o) => o.providerId === user.id)
      .map((o) => enrichOrder(o, data, users))
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    res.json({ orders: mine });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Помилка завантаження замовлень' });
  }
});

app.patch('/api/provider/orders/:id', requireAuth, requireProvider, async (req, res) => {
  try {
    const user = getSessionUser(req);
    const status = req.body.status;
    if (!ORDER_STATUSES.includes(status)) {
      return res.status(400).json({ error: 'Невірний статус' });
    }
    const orders = await readOrders();
    const order = orders.find((o) => o.id === req.params.id);
    if (!order) return res.status(404).json({ error: 'Замовлення не знайдено' });
    if (order.providerId !== user.id) {
      return res.status(403).json({ error: 'Немає доступу до цього замовлення' });
    }
    order.status = status;
    if (req.body.providerNote !== undefined) {
      order.providerNote = String(req.body.providerNote || '').trim().slice(0, 1000);
    }
    order.updatedAt = new Date().toISOString();
    await writeOrders(orders);
    const [data, users] = await Promise.all([readData(), readUsers()]);
    const enriched = enrichOrder(order, data, users);
    notifyOrderStatus({
      clientId: order.clientId,
      serviceName: order.serviceName,
      status: order.status,
      locationTitle: enriched.locationTitle,
    }).catch(() => {});
    res.json({ ok: true, order: enriched });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Помилка оновлення статусу' });
  }
});

app.post('/api/orders', requireAuth, requireClient, async (req, res) => {
  try {
    const user = getSessionUser(req);
    const locationId = req.body.locationId?.trim();
    const serviceName = req.body.serviceName?.trim();
    const preferredAt = String(req.body.preferredAt || '').trim().slice(0, 80);
    const note = String(req.body.note || req.body.clientNote || '').trim().slice(0, 1000);
    const contactMode = ['call', 'message', 'any'].includes(req.body.contactMode)
      ? req.body.contactMode
      : 'any';

    if (!locationId || !serviceName) {
      return res.status(400).json({ error: 'Вкажіть локацію та послугу' });
    }

    const data = await readData();
    const loc = findLocation(data, locationId);
    if (!loc) return res.status(404).json({ error: 'Локацію не знайдено' });

    const price =
      (loc.prices && loc.prices[serviceName]) ||
      'уточнюйте';

    const serviceId = makeServiceId(locationId, serviceName);
    const order = {
      id: crypto.randomUUID(),
      clientId: user.id,
      providerId: loc.providerId || null,
      locationId,
      serviceId,
      serviceName,
      price,
      preferredAt: preferredAt || null,
      note: note || null,
      contactMode,
      status: 'Очікує',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const orders = await readOrders();
    orders.push(order);
    await writeOrders(orders);

    const users = await readUsers();
    const enriched = enrichOrder(order, data, users);
    if (order.providerId) {
      notifyNewOrder({
        providerId: order.providerId,
        clientLogin: enriched.clientLogin,
        locationTitle: enriched.locationTitle,
        serviceName: order.serviceName,
        preferredAt: order.preferredAt,
        note: order.note,
      }).catch(() => {});
    }
    res.status(201).json({ ok: true, order: enriched });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Помилка створення замовлення' });
  }
});

app.get('/api/client/dashboard', requireAuth, requireClient, async (req, res) => {
  try {
    const user = getSessionUser(req);
    const [orders, favorites, data, users] = await Promise.all([
      readOrders(),
      readFavorites(),
      readData(),
      readUsers(),
    ]);

    const myOrders = orders
      .filter((o) => o.clientId === user.id)
      .map((o) => enrichOrder(o, data, users))
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

    const myFavIds = favorites
      .filter((f) => f.clientId === user.id)
      .map((f) => f.locationId);

    const favoriteLocations = myFavIds
      .map((id) => findLocation(data, id))
      .filter(Boolean)
      .map((loc) => ({
        id: loc.id,
        title: loc.title,
        address: loc.address,
        cat: loc.cat,
        openStatus: loc.openStatus,
      }));

    res.json({ orders: myOrders, favorites: favoriteLocations });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Помилка завантаження кабінету' });
  }
});

app.get('/api/client/favorites', requireAuth, requireClient, async (req, res) => {
  try {
    const user = getSessionUser(req);
    const favorites = await readFavorites();
    const ids = favorites.filter((f) => f.clientId === user.id).map((f) => f.locationId);
    res.json({ locationIds: ids });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Помилка' });
  }
});

app.post('/api/client/favorites', requireAuth, requireClient, async (req, res) => {
  try {
    const user = getSessionUser(req);
    const locationId = req.body.locationId?.trim();
    if (!locationId) return res.status(400).json({ error: 'Вкажіть locationId' });

    const data = await readData();
    if (!findLocation(data, locationId)) {
      return res.status(404).json({ error: 'Локацію не знайдено' });
    }

    const favorites = await readFavorites();
    const exists = favorites.some((f) => f.clientId === user.id && f.locationId === locationId);
    if (!exists) {
      favorites.push({
        clientId: user.id,
        locationId,
        addedAt: new Date().toISOString(),
      });
      await writeFavorites(favorites);
    }
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Помилка додавання в обране' });
  }
});

app.delete('/api/client/favorites/:locationId', requireAuth, requireClient, async (req, res) => {
  try {
    const user = getSessionUser(req);
    const locationId = req.params.locationId;
    let favorites = await readFavorites();
    favorites = favorites.filter(
      (f) => !(f.clientId === user.id && f.locationId === locationId)
    );
    await writeFavorites(favorites);
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Помилка видалення з обраного' });
  }
});

app.get('/api/geocode/reverse', requireAuth, requireProviderOrAdmin, async (req, res) => {
  try {
    const result = await reverseGeocodeLatLng(req.query.lat, req.query.lng);
    res.json({ ok: true, ...result });
  } catch (err) {
    clientError(res, 400, err, 'Не вдалося визначити адресу');
  }
});

app.get('/api/geocode/search', requireAuth, requireAdmin, async (req, res) => {
  try {
    const q = String(req.query.q || '').trim();
    if (q.length < 2) return res.status(400).json({ error: 'Вкажіть місце для пошуку' });
    const hit = await geocodeCityUkraine(q);
    res.json({
      ok: true,
      name: hit.name || q,
      lat: hit.center.lat,
      lng: hit.center.lng,
      bbox: hit.bbox || null,
    });
  } catch (err) {
    clientError(res, 400, err, 'Місце не знайдено');
  }
});

app.get('/api/provider/claimable', requireAuth, requireProvider, async (req, res) => {
  try {
    const user = getSessionUser(req);
    const fullUser = (await readUsers()).find((u) => u.id === user.id) || user;
    const accountPhone = formatLocationPhone(fullUser.phone || '');
    const queryPhone = formatLocationPhone(req.query.phone || '');
    const matchPhone = queryPhone || accountPhone;
    const data = await readData();
    const claimable = matchPhone
      ? activeLocations(data.mockLocations)
          .filter((loc) => isClaimableLocation(loc) && phonesMatch(matchPhone, loc.phone))
          .map(publicClaimPreview)
      : [];
    res.json({
      ok: true,
      phone: accountPhone || null,
      telegramLinked: Boolean(
        fullUser.telegramId || (accountPhone && (await getTelegramIdForPhone(accountPhone)))
      ),
      locations: claimable,
    });
  } catch (err) {
    console.error('[claimable]', err);
    res.status(500).json({ error: 'Не вдалося завантажити список' });
  }
});

app.get('/api/provider/locations/:id/claim-info', requireAuth, requireProvider, async (req, res) => {
  try {
    const user = getSessionUser(req);
    const fullUser = (await readUsers()).find((u) => u.id === user.id) || user;
    const data = await readData();
    const loc = findLocation(data, req.params.id);
    if (!loc || isLocationTrashed(loc)) {
      return res.status(404).json({ error: 'Локацію не знайдено' });
    }
    const accountPhone = formatLocationPhone(fullUser.phone || '');
    const locPhone = formatLocationPhone(loc.phone);
    const phoneMatch = Boolean(accountPhone && locPhone && phonesMatch(accountPhone, locPhone));
    res.json({
      ok: true,
      location: publicClaimPreview(loc),
      claimable: isClaimableLocation(loc) && phoneMatch,
      ownedByYou: loc.providerId === user.id,
      hasOwner: Boolean(loc.providerId),
      phoneMatch,
      accountPhone: accountPhone || null,
      locationHasPhone: Boolean(locPhone),
      telegramLinked: Boolean(
        fullUser.telegramId || (accountPhone && (await getTelegramIdForPhone(accountPhone)))
      ),
    });
  } catch (err) {
    console.error('[claim-info]', err);
    res.status(500).json({ error: 'Помилка' });
  }
});

function claimReturnPath(locationId) {
  return `/p/${encodeURIComponent(locationId)}?claim=1`;
}

function claimRegisterPath(locationId, phone, extra = {}) {
  const formatted = formatLocationPhone(phone);
  return claimInvite.cardClaimRegisterHref({
    id: locationId,
    title: extra && extra.title ? extra.title : '',
    phonePrefill: formatted || '',
  });
}

async function adoptListingPhoneIfEmpty(user, listingPhone) {
  const accountPhone = formatLocationPhone(user.phone || '');
  if (accountPhone) return { user, changed: false };
  const conflict = (await readUsers()).find(
    (u) => u.id !== user.id && phonesMatch(u.phone, listingPhone)
  );
  if (conflict) return { user, changed: false };
  const updErr = await updateUserPhone(user.id, listingPhone);
  if (updErr) {
    console.warn('[claim] set phone skip:', updErr.message);
    return { user, changed: false };
  }
  return { user: { ...user, phone: listingPhone }, changed: true };
}

app.post('/api/locations/:id/claim-by-phone', claimRateLimit, async (req, res) => {
  try {
    const locationId = String(req.params.id || '').trim();
    const submittedPhone = formatLocationPhone(req.body?.phone || '');
    const claimAll = req.body?.claimAll !== false;
    const data = await readData();
    const loc = findLocation(data, locationId);
    if (!loc || isLocationTrashed(loc)) {
      return res.status(404).json({ error: 'Локацію не знайдено' });
    }
    const locPhone = formatLocationPhone(loc.phone);
    if (!locPhone || locPhone.replace(/\D/g, '').length < 10) {
      return res.status(400).json({
        error:
          'У точки немає телефону для підтвердження. Напишіть через «Повідомити про помилку».',
        needsFeedback: true,
      });
    }
    if (!submittedPhone || submittedPhone.replace(/\D/g, '').length < 10) {
      return res.status(400).json({ error: 'Вкажіть коректний номер телефону' });
    }
    let user = getSessionUser(req);
    if (user && user.role === 'admin') {
      return res.status(403).json({
        error: 'Адмін не забирає точки з карти. Призначте власника в адмінці.',
        adminUrl: '/admin?pane=locations&loc=' + encodeURIComponent(locationId),
      });
    }

    if (user) {
      const fullUser = (await readUsers()).find((u) => u.id === user.id) || user;
      if (user.role === 'client') {
        user = await promoteClientToProvider(fullUser, {
          companyName: fullUser.login || 'Майстер',
          phone: formatLocationPhone(fullUser.phone) || submittedPhone,
        });
        setSessionUser(res, user);
      } else {
        user = fullUser;
      }
    }

    const handled = await handleOwnerClaim(req, {
      locationId,
      user,
      submittedPhone,
      mode: 'by-phone',
      claimAll,
    });
    if (handled.body && handled.body.role == null && user) handled.body.role = user.role;
    return res.status(handled.status || 200).json(handled.body);
  } catch (err) {
    console.error('[claim-by-phone]', err);
    clientError(res, 500, err, 'Не вдалося забрати заклад');
  }
});


app.post('/api/locations/:id/claim-self', requireAuth, async (req, res) => {
  try {
    const locationId = String(req.params.id || '').trim();
    let user = getSessionUser(req);
    if (!user) {
      return res.status(401).json({
        error: 'Увійдіть, щоб забрати картку',
        needsRegister: true,
        registerUrl: claimRegisterPath(locationId, req.body?.phone || ''),
      });
    }
    if (user.role === 'admin') {
      return res.status(403).json({
        error: 'Адмін не забирає точки з карти. Призначте власника в адмінці.',
        adminUrl: '/admin?pane=locations&loc=' + encodeURIComponent(locationId),
      });
    }
    const fullUser = (await readUsers()).find((u) => u.id === user.id) || user;
    if (user.role === 'client') {
      user = await promoteClientToProvider(fullUser, {
        companyName: fullUser.login || 'Майстер',
        phone: formatLocationPhone(fullUser.phone),
      });
      setSessionUser(res, user);
    } else {
      user = fullUser;
    }
    const handled = await handleOwnerClaim(req, {
      locationId,
      user,
      mode: 'self',
      claimAll: req.body?.claimAll !== false,
      note: req.body?.note,
    });
    if (handled.body && handled.body.role == null) handled.body.role = user.role;
    return res.status(handled.status || 200).json(handled.body);
  } catch (err) {
    console.error('[claim-self]', err);
    clientError(res, 500, err, 'Не вдалося забрати заклад');
  }
});

async function handleClaimTelegram(req, res) {
  try {
    const locationId = String(req.params.id || '').trim();
    // Claim only needs id, provider and trash flags already on the public catalog.
    // Do not fetch the full card or write card:<id> when a crawler follows this link.
    const catalog = await readPublicData();
    let loc = (catalog.mockLocations || []).find((row) => row && String(row.id) === locationId) || null;
    if (!loc) loc = await readLocationDetail(locationId);
    if (!loc || isLocationTrashed(loc)) {
      return res.status(404).json({ error: 'Локацію не знайдено' });
    }
    if (loc.providerId) {
      return res.status(409).json({ error: 'Точку вже забрав інший майстер' });
    }
    const signed = claimTelegram.signStartToken(locationId, { secret: JWT_SECRET });
    if (!signed.ok) {
      return res.status(500).json({ error: 'Не вдалося створити посилання в Telegram' });
    }
    const botUrl = claimTelegram.buildBotStartUrl(signed.token);
    res.set('Cache-Control', 'no-store');
    if (
      claimTelegram.shouldRedirectClaimTelegram({
        accept: req.headers.accept,
        redirect: req.query.redirect,
      })
    ) {
      return res.redirect(302, botUrl);
    }
    return res.json({ ok: true, botUrl, expiresAt: signed.expiresAt });
  } catch (err) {
    console.error('[claim-telegram]', err);
    res.status(500).json({ error: 'Не вдалося відкрити Telegram' });
  }
}

app.get('/api/locations/:id/claim-telegram', claimRateLimit, handleClaimTelegram);
app.post('/api/locations/:id/claim-telegram', claimRateLimit, handleClaimTelegram);

app.get('/api/auth/claim-login', async (req, res) => {
  try {
    const consumed = await claimTelegramApply.consumeClaimLoginToken(String(req.query.t || ''), {
      secret: JWT_SECRET,
    });
    if (!consumed.ok) {
      const msg =
        consumed.error === 'expired' || consumed.error === 'used'
          ? 'Посилання недійсне або вже використане. Увійдіть через Telegram на сайті.'
          : 'Недійсне посилання для входу.';
      res.status(400);
      res.type('html');
      return res.send(
        `<!doctype html><html lang="uk"><meta charset="utf-8"><title>MapFix</title><p>${msg}</p><p><a href="/login.html">Увійти</a></p>`
      );
    }
    let user = (await readUsers()).find((row) => row.id === consumed.userId);
    if (!user) user = await claimTelegramApply.findUserById(consumed.userId);
    if (!user) return res.redirect('/login.html');
    setSessionUser(res, user);
    const next = String(req.query.next || '/admin').trim();
    const safe = next.startsWith('/') && !next.startsWith('//') && !next.includes('\\') ? next : '/admin';
    return res.redirect(302, safe);
  } catch (err) {
    console.error('[claim-login]', err);
    res.redirect('/login.html');
  }
});

app.post('/api/claim/funnel', analyticsRateLimit, async (req, res) => {
  try {
    const type = String(req.body?.type || '').trim();
    const allowed = new Set(['claim_cta_click', 'claim_registration_started']);
    if (!allowed.has(type)) {
      return res.status(400).json({ error: 'Невірний тип події воронки' });
    }
    const locationId = String(req.body?.locationId || '').trim().slice(0, 80);
    await logClaimFunnel(req, type, locationId, getSessionUser(req));
    res.json({ ok: true, type });
  } catch (err) {
    console.error('[claim/funnel]', err);
    res.status(500).json({ error: 'Не вдалося записати подію' });
  }
});

app.post('/api/provider/locations/:id/claim/request', requireAuth, requireProvider, async (req, res) => {
  try {
    const user = getSessionUser(req);
    const fullUser = (await readUsers()).find((u) => u.id === user.id) || user;
    const data = await readData();
    const loc = findLocation(data, req.params.id);
    if (!loc || isLocationTrashed(loc)) {
      return res.status(404).json({ error: 'Локацію не знайдено' });
    }
    if (loc.providerId) {
      return res.status(409).json({
        error:
          loc.providerId === user.id
            ? 'Ця точка вже ваша'
            : 'Точку вже забрав інший майстер',
      });
    }
    const locPhone = formatLocationPhone(loc.phone);
    if (!locPhone) {
      return res.status(400).json({
        error: 'У точки немає телефону. Напишіть у підтримку — адмін призначить вручну.',
      });
    }

    let accountPhone = formatLocationPhone(fullUser.phone || '');
    // Allow adopting location phone onto account if empty
    if (!accountPhone) {
      const conflict = (await readUsers()).find(
        (u) => u.id !== user.id && phonesMatch(u.phone, locPhone)
      );
      if (conflict) {
        return res.status(409).json({
          error: 'Цей телефон уже привʼязаний до іншого акаунта',
        });
      }
      const updErr = await updateUserPhone(user.id, locPhone);
      if (updErr) {
        console.error('[claim] set phone:', updErr.message);
        return res.status(500).json({ error: 'Не вдалося зберегти телефон в акаунт' });
      }
      accountPhone = locPhone;
    }

    if (!phonesMatch(accountPhone, locPhone)) {
      const handled = await handleOwnerClaim(req, {
        locationId: req.params.id,
        user: { ...fullUser, phone: accountPhone },
        mode: 'self',
      });
      return res.status(handled.status || 200).json(handled.body);
    }

    const otpResult = await otpAuth.requestOtp(accountPhone, JWT_SECRET);
    if (!otpResult.ok) {
      const map = {
        invalid_phone: 'Некоректний телефон',
        user_not_found: 'Спочатку збережіть цей телефон у профілі',
        telegram_not_linked: 'Підключіть Telegram до цього номера — код прийде в бот',
        too_many_requests: 'Зачекайте хвилину перед повторним запитом коду',
        db_error: 'Помилка бази OTP',
      };
      const status = otpResult.error === 'telegram_not_linked' ? 403 : 400;
      return res.status(status).json({
        error: map[otpResult.error] || 'Не вдалося надіслати код',
        code: otpResult.error,
        needsTelegramLink: otpResult.error === 'telegram_not_linked',
      });
    }

    const sendResult = await sendOtpToTelegram(accountPhone, otpResult.code);
    if (!sendResult.ok) {
      await otpAuth.cancelOtpById(otpResult.otpId);
      return res.status(503).json({
        error: 'Не вдалося надіслати код у Telegram',
        code: sendResult.error,
      });
    }

    res.json({
      ok: true,
      phone: accountPhone,
      expiresAt: otpResult.expiresAt,
      message: 'Код надіслано в Telegram. Введіть його, щоб забрати заклад.',
    });
  } catch (err) {
    console.error('[claim/request]', err);
    res.status(500).json({ error: 'Помилка запиту claim' });
  }
});

app.post('/api/provider/locations/:id/claim/confirm', requireAuth, requireProvider, async (req, res) => {
  try {
    const user = getSessionUser(req);
    const code = String(req.body?.code || '').trim();
    const claimAll = Boolean(req.body?.claimAll);
    const fullUser = (await readUsers()).find((u) => u.id === user.id) || user;
    const accountPhone = formatLocationPhone(fullUser.phone || '');
    if (!accountPhone) {
      return res.status(400).json({ error: 'Спочатку підтвердіть телефон (запит коду)' });
    }

    const verify = await otpAuth.verifyOtp(accountPhone, code, JWT_SECRET);
    if (!verify.ok) {
      const map = {
        invalid_code: 'Невірний код',
        code_expired: 'Код прострочено',
        code_not_found: 'Спочатку запросіть код',
        too_many_attempts: 'Забагато спроб',
      };
      return res.status(400).json({ error: map[verify.error] || 'Код не підтверджено' });
    }
    if (verify.user?.id && verify.user.id !== user.id) {
      return res.status(403).json({ error: 'Код належить іншому акаунту' });
    }

    const data = await readData();
    const primary = findLocation(data, req.params.id);
    if (!primary || isLocationTrashed(primary)) {
      return res.status(404).json({ error: 'Локацію не знайдено' });
    }
    if (!phonesMatch(accountPhone, primary.phone)) {
      const handled = await reviewInsteadOfClaim(req, {
        loc: primary,
        user: { ...fullUser, phone: accountPhone },
        userPhone: accountPhone,
        reason: 'account_mismatch',
      });
      return res.status(handled.status || 200).json(handled.body);
    }

    const share = assessPhoneShare(activeLocations(data.mockLocations), accountPhone, phonesMatch);
    if (share.needsReview) {
      const handled = await reviewInsteadOfClaim(req, {
        loc: primary,
        user: { ...fullUser, phone: accountPhone },
        userPhone: accountPhone,
        reason: 'shared_phone',
        share,
      });
      return res.status(handled.status || 200).json(handled.body);
    }

    const targets = claimAll
      ? activeLocations(data.mockLocations).filter(
          (loc) => isClaimableLocation(loc) && phonesMatch(accountPhone, loc.phone)
        )
      : [primary];

    if (!targets.length) {
      return res.status(409).json({ error: 'Немає доступних точок для claim' });
    }

    const now = new Date().toISOString();
    const claimed = [];
    const newlyClaimed = [];
    for (const loc of targets) {
      if (loc.providerId && loc.providerId !== user.id) continue;
      const wasMine = loc.providerId === user.id;
      loc.providerId = user.id;
      loc.claimedAt = now;
      loc.claimMethod = loc.claimMethod || 'phone';
      claimed.push(loc);
      if (!wasMine) newlyClaimed.push(loc);
    }
    await persistLocationsPatch(data, claimed);
    for (const loc of newlyClaimed) {
      await logClaimStage(req, loc.id, 'success');
      await logClaimFunnel(req, 'claim_success', loc.id, user);
    }
    res.json({
      ok: true,
      claimedCount: claimed.length,
      alreadyOwned: newlyClaimed.length === 0 && claimed.length > 0,
      locations: claimed.map(publicClaimPreview),
    });
  } catch (err) {
    console.error('[claim/confirm]', err);
    res.status(500).json({ error: 'Не вдалося забрати заклад' });
  }
});


app.get('/api/admin/claim-requests', requireAuth, requireAdmin, async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    const listed = await claimRequests.listClaimRequests({ status: String(req.query.status || '').trim() });
    if (!listed.ok) {
      return res.status(listed.missing ? 503 : 500).json({ error: listed.error, missing: listed.missing });
    }
    const [data, users] = await Promise.all([readData(), readUsers().catch(() => [])]);
    const requests = listed.requests.map((row) => enrichClaimRequest(row, data, users));
    res.json({ ok: true, requests, pendingCount: listed.pendingCount });
  } catch (err) {
    console.error('[admin claim-requests]', err);
    res.status(500).json({ error: 'Не вдалося завантажити заявки' });
  }
});

app.post('/api/admin/claim-requests/:id/review', requireAuth, requireAdmin, async (req, res) => {
  try {
    const status = String(req.body?.status || '').trim();
    const adminNote = req.body?.adminNote;
    const admin = getSessionUser(req);
    const reviewed = await claimRequests.reviewClaimRequest(req.params.id, {
      status,
      adminUserId: admin?.id,
      adminNote,
      async transfer(request) {
        return transferCardToUser(request.locationId, request.userId, { claimMethod: 'manual' });
      },
    });
    if (!reviewed.ok) {
      return res.status(reviewed.status || 400).json({ error: reviewed.error, request: reviewed.request });
    }
    if (reviewed.request.status === 'approved') {
      await logClaimFunnel(req, 'claim_success', reviewed.request.locationId, { id: reviewed.request.userId, role: 'provider' });
    }
    const [data, users] = await Promise.all([readData(), readUsers().catch(() => [])]);
    res.json({ ok: true, request: enrichClaimRequest(reviewed.request, data, users) });
  } catch (err) {
    console.error('[admin claim-requests review]', err);
    res.status(500).json({ error: 'Не вдалося оновити заявку' });
  }
});

app.post('/api/admin/locations/:id/assign', requireAuth, requireAdmin, async (req, res) => {
  try {
    const providerIdRaw = req.body?.providerId;
    const providerId =
      providerIdRaw === null || providerIdRaw === ''
        ? null
        : String(providerIdRaw || '').trim();
    const data = await readData();
    const loc = findLocation(data, req.params.id);
    if (!loc) return res.status(404).json({ error: 'Локацію не знайдено' });

    if (providerId) {
      const users = await readUsers();
      const provider = users.find((u) => u.id === providerId && u.role === 'provider');
      if (!provider) {
        return res.status(400).json({ error: 'Провайдера не знайдено' });
      }
      loc.providerId = provider.id;
      loc.claimedAt = new Date().toISOString();
      loc.claimMethod = String(req.body?.claimMethod || loc.claimMethod || 'manual');
    } else {
      loc.providerId = null;
      loc.claimedAt = null;
    }
    await persistLocationsPatch(data, [loc]);
    res.json({ ok: true, location: loc });
  } catch (err) {
    console.error('[assign]', err);
    res.status(500).json({ error: 'Не вдалося призначити власника' });
  }
});

app.post('/api/provider/locations', requireAuth, rejectClientFromPanel, requireProviderOrAdmin, async (req, res) => {
  try {
    const user = getSessionUser(req);
    if (req.body?.providerId !== undefined) {
      return res.status(400).json({ error: 'providerId визначається сервером з сесії' });
    }

    if (!req.body?.title?.trim()) {
      return res.status(400).json({ error: 'Вкажіть назву закладу' });
    }
    if (!req.body?.address?.trim()) {
      return res.status(400).json({ error: 'Вкажіть адресу' });
    }
    if (!req.body?.cat?.trim()) {
      return res.status(400).json({ error: 'Оберіть категорію (cat)' });
    }

    const data = await readData();
    const loc = defaultLocation(user.id, req.body);
    if (loc.providerId !== user.id) {
      return res.status(500).json({ error: 'Помилка прив\'язки локації до користувача' });
    }
    // Only `block` stops a card (casino/loans, alcohol/tobacco, test names, closed places, exact duplicate).
    // Admins may create QA cards, so test names are not blocked for them.
    const screened = screenLocation(loc, {
      existing: activeLocations(data.mockLocations),
      skip: user.role === 'admin' ? ['test_name'] : [],
    });
    if (screened.verdict === 'block') {
      return res.status(422).json({
        error: 'Картку не можна додати: назва або опис не підходять для сервісу Mapfix, або така картка вже є. Напишіть у підтримку, якщо це помилка.',
        code: 'screening_block',
        screening: screeningSummary(screened),
      });
    }
    data.mockLocations.push(loc);
    await persistLocationsPatch(data, [loc]);
    res.status(201).json({ ok: true, location: loc });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Помилка створення локації' });
  }
});

app.put('/api/provider/locations/:id', requireAuth, requireProviderOrAdmin, async (req, res) => {
  try {
    const user = getSessionUser(req);
    const data = await readData();
    const loc = findLocation(data, req.params.id);
    if (!canManageLocation(loc, user)) {
      return res.status(403).json({ error: 'Немає доступу до цієї локації' });
    }

    // A master cannot turn an existing card into a forbidden topic by editing it.
    // Checked on a copy before anything is changed in the cached object.
    if (['title', 'text', 'address'].some((f) => req.body[f] !== undefined)) {
      const preview = { ...loc };
      for (const f of ['title', 'text', 'address']) {
        if (req.body[f] !== undefined) preview[f] = req.body[f];
      }
      const screened = screenLocation(preview, { only: CONTENT_CODES });
      if (screened.verdict === 'block') {
        return res.status(422).json({
          error: 'Назва або опис не підходять для сервісу Mapfix. Напишіть у підтримку, якщо це помилка.',
          code: 'screening_block',
          screening: screeningSummary(screened),
        });
      }
    }

    const fields = ['title', 'text', 'address', 'workingHours', 'openStatus'];
    fields.forEach((f) => {
      if (req.body[f] !== undefined) loc[f] = req.body[f];
    });
    if (req.body.phone !== undefined) {
      loc.phone = formatLocationPhone(req.body.phone);
    }
    if (req.body.lat !== undefined) loc.lat = Number(req.body.lat);
    if (req.body.lng !== undefined) loc.lng = Number(req.body.lng);

    if (req.body.cat !== undefined) {
      const catKey = String(req.body.cat || '').trim();
      if (!catKey || !data.masterCatalog?.[catKey]) {
        return res.status(400).json({ error: 'Оберіть дійсну категорію з каталогу' });
      }
      loc.cat = catKey;
    }

    if (req.body.customSubcats && typeof req.body.customSubcats === 'object') {
      loc.customSubcats = req.body.customSubcats;
    }

    if (Array.isArray(req.body.subcats)) {
      const validSubs = data.masterCatalog?.[loc.cat]?.subcats || {};
      const customKeys = new Set(Object.keys(loc.customSubcats || {}));
      const next = [
        ...new Set(
          req.body.subcats
            .map(String)
            .map((s) => s.trim())
            .filter(Boolean)
        ),
      ];
      loc.subcats = next.filter((s) => validSubs[s] || customKeys.has(s));
      if (!loc.subcats.length) {
        return res.status(400).json({ error: 'Оберіть хоча б одну підкатегорію' });
      }
    }

    if (req.body.prices && typeof req.body.prices === 'object') {
      // Full editor save replaces the price list (unchecked services are removed).
      const nextPrices = normalizePricesMap(req.body.prices);
      const profile = data.providerProfiles?.[loc.providerId || user.id] || null;
      const ent = await billing.getEntitlementsForUser(user, profile);
      if (ent.maxPrices != null && Object.keys(nextPrices).length > ent.maxPrices) {
        return res.status(403).json({
          error: `На безкоштовному тарифі — до ${ent.maxPrices} послуг із ціною. Підписка Pro знімає ліміт.`,
          code: 'subscription_required',
          billing: ent,
        });
      }
      loc.prices = nextPrices;
    }
    if (req.body.schedule) loc.schedule = req.body.schedule;

    const persisted = await persistLocationsPatch(data, [loc]);
    if (!persisted?.ok) {
      return res.status(500).json({
        error:
          persisted?.error?.message ||
          'Не вдалося зберегти локацію в базу. Назву/дані не записано.',
      });
    }
    res.json({ ok: true, location: loc });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Помилка оновлення локації' });
  }
});

app.delete('/api/provider/locations/:id', requireAuth, requireProviderOrAdmin, async (req, res) => {
  try {
    const user = getSessionUser(req);
    const data = await readData();
    const idx = data.mockLocations.findIndex((l) => l.id === req.params.id);
    if (idx === -1) return res.status(404).json({ error: 'Локацію не знайдено' });
    if (!canManageLocation(data.mockLocations[idx], user)) {
      return res.status(403).json({ error: 'Немає доступу до цієї локації' });
    }
    const [removed] = data.mockLocations.splice(idx, 1);
    const photos = normalizePhotos(removed.photos);
    for (const photo of photos) {
      await deleteLocationPhotoFile(photo.path);
    }
    await persistLocationsPatch(data, []);
    try {
      await supabaseClient.from('locations').delete().eq('id', removed.id);
    } catch (_) {
      /* optional */
    }
    res.json({ ok: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Помилка видалення локації' });
  }
});

app.post('/api/provider/locations/:id/photos', requireAuth, requireProviderOrAdmin, async (req, res) => {
  try {
    const user = getSessionUser(req);
    const data = await readData();
    const loc = findLocation(data, req.params.id);
    if (!canManageLocation(loc, user)) {
      return res.status(403).json({ error: 'Немає доступу до цієї локації' });
    }

    const profile = data.providerProfiles?.[loc.providerId || user.id] || null;
    const ent = await billing.getEntitlementsForUser(user, profile);
    const maxPhotos = ent.maxPhotos ?? billing.FREE_MAX_PHOTOS;

    loc.photos = normalizePhotos(loc.photos);
    if (maxPhotos <= 0) {
      return res.status(403).json({
        error:
          'Завантаження фото доступне на підписці Mapfix Pro (або в пробному періоді). Оформіть підписку в розділі «Підписка».',
        code: 'subscription_required',
        billing: ent,
      });
    }
    if (loc.photos.length >= maxPhotos) {
      return res.status(400).json({
        error: `Можна завантажити не більше ${maxPhotos} фото`,
        maxPhotos,
      });
    }

    const dataUrl = req.body?.dataUrl || req.body?.image;
    if (!dataUrl) {
      return res.status(400).json({ error: 'Надішліть фото (dataUrl)' });
    }

    const photo = await uploadLocationPhoto({
      locationId: loc.id,
      providerId: user.id,
      dataUrl,
    });
    loc.photos.push(photo);
    await persistLocationsPatch(data, [loc]);
    res.status(201).json({ ok: true, photo, photos: loc.photos, maxPhotos });
  } catch (err) {
    console.error('[POST /api/provider/locations/:id/photos]', err);
    clientError(res, 400, err, 'Помилка завантаження фото');
  }
});

app.delete('/api/provider/locations/:id/photos/:photoId', requireAuth, requireProviderOrAdmin, async (req, res) => {
  try {
    const user = getSessionUser(req);
    const data = await readData();
    const loc = findLocation(data, req.params.id);
    if (!canManageLocation(loc, user)) {
      return res.status(403).json({ error: 'Немає доступу до цієї локації' });
    }

    loc.photos = normalizePhotos(loc.photos);
    const idx = loc.photos.findIndex((p) => p.id === req.params.photoId);
    if (idx === -1) return res.status(404).json({ error: 'Фото не знайдено' });
    const [removed] = loc.photos.splice(idx, 1);
    await deleteLocationPhotoFile(removed.path);
    await persistLocationsPatch(data, [loc]);
    res.json({ ok: true, photos: loc.photos });
  } catch (err) {
    console.error('[DELETE photo]', err);
    res.status(500).json({ error: 'Помилка видалення фото' });
  }
});

app.post('/api/provider/locations/:id/prices', requireAuth, requireProviderOrAdmin, async (req, res) => {
  try {
    const user = getSessionUser(req);
    const serviceName = req.body.serviceName?.trim();
    const price = req.body.price?.trim();
    const cat = req.body.cat;
    const subcats = req.body.subcats;

    if (!serviceName || !price) {
      return res.status(400).json({ error: 'Вкажіть назву послуги та ціну' });
    }
    if (!isValidPrice(price)) {
      return res.status(400).json({ error: 'Ціна має містити число (наприклад 650 або 650 грн)' });
    }

    const data = await readData();
    const loc = findLocation(data, req.params.id);
    if (!canManageLocation(loc, user)) {
      return res.status(403).json({ error: 'Немає доступу до цієї локації' });
    }

    if (!loc.prices) loc.prices = {};
    const isNewService = !Object.prototype.hasOwnProperty.call(loc.prices, serviceName);
    if (isNewService) {
      const profile = data.providerProfiles?.[loc.providerId || user.id] || null;
      const ent = await billing.getEntitlementsForUser(user, profile);
      const maxPrices = ent.maxPrices;
      if (maxPrices != null && Object.keys(loc.prices).length >= maxPrices) {
        return res.status(403).json({
          error: `На безкоштовному тарифі — до ${maxPrices} послуг із ціною. Підписка Pro знімає ліміт.`,
          code: 'subscription_required',
          billing: ent,
        });
      }
    }
    loc.prices[serviceName] = formatPrice(price);
    if (cat) loc.cat = cat;
    if (Array.isArray(subcats) && subcats.length) {
      loc.subcats = [...new Set([...(loc.subcats || []), ...subcats])];
    }

    await persistLocationsPatch(data, [loc]);
    res.json({ ok: true, location: loc });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Помилка збереження послуги' });
  }
});

app.delete('/api/provider/locations/:id/prices', requireAuth, requireProviderOrAdmin, async (req, res) => {
  try {
    const user = getSessionUser(req);
    const serviceName = req.body.serviceName?.trim();
    if (!serviceName) return res.status(400).json({ error: 'Вкажіть назву послуги' });

    const data = await readData();
    const loc = findLocation(data, req.params.id);
    if (!canManageLocation(loc, user)) {
      return res.status(403).json({ error: 'Немає доступу до цієї локації' });
    }

    delete loc.prices[serviceName];
    await persistLocationsPatch(data, [loc]);
    res.json({ ok: true, location: loc });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Помилка видалення послуги' });
  }
});

/** Build price-list rows from catalog (+ custom) services for a location's category/subcats. */
function buildLocationPriceTemplateRows(masterCatalog, loc) {
  const catKey = loc?.cat;
  const cat = masterCatalog?.[catKey];
  const rows = [];
  const seen = new Set();
  const custom =
    loc?.customSubcats && typeof loc.customSubcats === 'object' && !Array.isArray(loc.customSubcats)
      ? loc.customSubcats
      : {};
  const subKeys =
    Array.isArray(loc?.subcats) && loc.subcats.length
      ? loc.subcats
      : [
          ...Object.keys(cat?.subcats || {}),
          ...Object.keys(custom).filter((k) => custom[k]?.category === catKey || !custom[k]?.category),
        ];

  for (const subKey of subKeys) {
    const sub = cat?.subcats?.[subKey];
    const customSub = custom[subKey];
    const subLabel = sub?.name || customSub?.name || subKey;

    if (sub) {
      for (const item of sub.items || []) {
        const name = String(item?.name || '').trim();
        if (!name || seen.has(name)) continue;
        seen.add(name);
        rows.push({
          service_name: name,
          price: loc.prices?.[name] || '',
          subcategory: subLabel,
          category: cat?.name || catKey || '',
        });
      }
    }

    if (customSub && Array.isArray(customSub.services)) {
      for (const raw of customSub.services) {
        const name = String(raw || '').trim();
        if (!name || seen.has(name)) continue;
        seen.add(name);
        rows.push({
          service_name: name,
          price: loc.prices?.[name] || '',
          subcategory: subLabel,
          category: cat?.name || catKey || '',
        });
      }
    }
  }

  for (const [name, price] of Object.entries(loc?.prices || {})) {
    if (seen.has(name)) continue;
    seen.add(name);
    rows.push({
      service_name: name,
      price: price || '',
      subcategory: '',
      category: cat?.name || catKey || '',
    });
  }

  return rows;
}

function csvEscapeCell(value) {
  const s = String(value ?? '');
  if (/[",\n\r;]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function priceTemplateToCsv(rows) {
  const header = ['Підкатегорія', 'Послуга', 'Ціна послуги грн'];
  const lines = [header.join(',')];
  for (const row of rows) {
    const price = String(row.price || '').replace(/\s*грн\.?$/i, '').trim();
    lines.push(
      [
        csvEscapeCell(row.subcategory || ''),
        csvEscapeCell(row.service_name),
        csvEscapeCell(price),
      ].join(',')
    );
  }
  return lines.join('\n') + '\n';
}

function parsePriceImportRows(rows) {
  if (!Array.isArray(rows)) return [];
  const out = [];
  for (const raw of rows) {
    if (!raw || typeof raw !== 'object') continue;
    const entries = Object.entries(raw).map(([k, v]) => [
      String(k)
        .trim()
        .toLowerCase()
        .replace(/\s+/g, ' '),
      v,
    ]);
    const map = Object.fromEntries(entries);
    const name = String(
      map.послуга ||
        map['назва послуги'] ||
        map.service_name ||
        map.service ||
        map.name ||
        map.назва ||
        map['service name'] ||
        ''
    ).trim();
    const price = String(
      map['ціна послуги грн'] ||
        map['ціна послуги'] ||
        map['ціна грн'] ||
        map.price ||
        map.ціна ||
        map.грн ||
        map.cost ||
        map['вартість'] ||
        ''
    ).trim();
    if (!name) continue;
    out.push({
      serviceName: name,
      price,
      subcategory: String(
        map.підкатегорія || map.subcategory || map.subcat || ''
      ).trim(),
    });
  }
  return out;
}

app.get('/api/provider/locations/:id/prices/template', requireAuth, requireProviderOrAdmin, async (req, res) => {
  try {
    const user = getSessionUser(req);
    const data = await readData();
    const loc = findLocation(data, req.params.id);
    if (!canManageLocation(loc, user)) {
      return res.status(403).json({ error: 'Немає доступу до цієї локації' });
    }

    const rows = buildLocationPriceTemplateRows(data.masterCatalog, loc);
    if (!rows.length) {
      return res.status(400).json({
        error:
          'Немає послуг для шаблону. Спочатку збережіть локацію з категорією та підкатегоріями.',
      });
    }

    const format = String(req.query.format || 'csv').toLowerCase();
    if (format === 'json') {
      return res.json({
        ok: true,
        locationId: loc.id,
        title: loc.title,
        rows,
        hint: 'Заповніть колонку «Ціна послуги грн» і імпортуйте файл назад у цю локацію',
      });
    }

    const csv = priceTemplateToCsv(rows);
    const safeName = String(loc.title || loc.id)
      .replace(/[^\wа-яіїєґ\- ]+/gi, '')
      .trim()
      .replace(/\s+/g, '_')
      .slice(0, 40) || 'location';
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="mapfix-prices-${safeName}.csv"`
    );
    // BOM so Excel opens Ukrainian text correctly
    res.send('\uFEFF' + csv);
  } catch (err) {
    console.error('[GET prices/template]', err);
    res.status(500).json({ error: 'Не вдалося сформувати шаблон прайсу' });
  }
});

app.post('/api/provider/locations/:id/prices/import', requireAuth, requireProviderOrAdmin, async (req, res) => {
  try {
    const user = getSessionUser(req);
    const data = await readData();
    const loc = findLocation(data, req.params.id);
    if (!canManageLocation(loc, user)) {
      return res.status(403).json({ error: 'Немає доступу до цієї локації' });
    }

    const parsed = parsePriceImportRows(req.body?.rows);
    if (!parsed.length) {
      return res.status(400).json({
        error:
          'У файлі немає рядків прайсу. Очікуються колонки «Послуга» та «Ціна послуги грн» (або service_name / price).',
      });
    }

    const replace = Boolean(req.body?.replace);
    const nextPrices = replace ? {} : { ...(loc.prices || {}) };
    let updated = 0;
    let skippedInvalid = 0;
    const invalid = [];

    for (const row of parsed) {
      if (!row.price) {
        // empty price = leave as-is (template download with blanks)
        continue;
      }
      if (!isValidPrice(row.price)) {
        skippedInvalid += 1;
        if (invalid.length < 8) invalid.push(row.serviceName);
        continue;
      }
      nextPrices[row.serviceName] = formatPrice(row.price);
      updated += 1;
    }

    if (!updated) {
      return res.status(400).json({
        error:
          'Не знайдено жодної валідної ціни. Заповніть колонку «Ціна послуги грн» (напр. 200 або 200 грн).',
        invalid,
      });
    }

    const profile = data.providerProfiles?.[loc.providerId || user.id] || null;
    const ent = await billing.getEntitlementsForUser(user, profile);
    const maxPrices = ent.maxPrices;
    const nextCount = Object.keys(nextPrices).length;
    if (maxPrices != null && nextCount > maxPrices) {
      return res.status(403).json({
        error: `На безкоштовному тарифі — до ${maxPrices} послуг із ціною (у файлі вийде ${nextCount}). Підписка Pro знімає ліміт.`,
        code: 'subscription_required',
        billing: ent,
        wouldHave: nextCount,
        maxPrices,
      });
    }

    loc.prices = nextPrices;
    await persistLocationsPatch(data, [loc]);
    res.json({
      ok: true,
      updated,
      skippedInvalid,
      invalid,
      pricesCount: Object.keys(loc.prices).length,
      location: loc,
    });
  } catch (err) {
    console.error('[POST prices/import]', err);
    clientError(res, 500, err, 'Помилка імпорту прайсу');
  }
});

app.put('/api/provider/profile', requireAuth, requireProviderOrAdmin, async (req, res) => {
  try {
    const user = getSessionUser(req);
    const data = await readData();
    if (!data.providerProfiles[user.id]) {
      data.providerProfiles[user.id] = {};
    }
    const profile = data.providerProfiles[user.id];
    const onlyBasicProfile =
      req.body.serviceCategories === undefined &&
      req.body.serviceSubcategories === undefined &&
      req.body.customSubcategories === undefined;

    const companyNameRaw =
      req.body.companyName !== undefined ? String(req.body.companyName || '').trim() : undefined;
    if (companyNameRaw !== undefined) {
      if (companyNameRaw.length < 2) {
        return res.status(400).json({ error: 'Назва компанії має містити щонайменше 2 символи' });
      }
      profile.companyName = companyNameRaw;
    }

    let phoneWarning = null;
    if (req.body.phone !== undefined) {
      const phoneRaw = String(req.body.phone || '').trim();
      if (!phoneRaw) {
        profile.phone = '';
        const clearErr = await updateUserPhone(user.id, null);
        if (clearErr && clearErr.code !== '23502') {
          console.warn('[profile] clear users.phone:', clearErr.message);
          phoneWarning = 'Назву збережено, але телефон очистити не вдалося';
        }
      } else {
        const normalizedPhone = normalizePhone(phoneRaw);
        if (!normalizedPhone || normalizedPhone.replace(/\D/g, '').length < 10) {
          // Do not block company rename when phone field is invalid.
          phoneWarning = 'Назву збережено. Телефон не оновлено: невірний формат';
        } else {
          const phoneError = await updateUserPhone(user.id, normalizedPhone);
          if (phoneError) {
            if (phoneError.code === '23505') {
              phoneWarning = 'Назву збережено. Цей телефон уже зайнятий іншим акаунтом';
            } else {
              console.warn('[profile] update users.phone:', phoneError.message);
              phoneWarning = 'Назву збережено, але телефон оновити не вдалося';
            }
          } else {
            profile.phone = normalizedPhone;
          }
        }
      }
    }

    if (req.body.serviceSubcategories !== undefined) {
      profile.serviceSubcategories = normalizeServiceSubcategories(
        req.body.serviceSubcategories,
        data.masterCatalog
      );
    }
    if (req.body.customSubcategories !== undefined) {
      profile.customSubcategories = normalizeCustomSubcategories(
        req.body.customSubcategories,
        data.masterCatalog
      );
    }
    if (req.body.serviceCategories !== undefined) {
      profile.serviceCategories = mergeProviderServiceCategories(
        normalizeServiceCategories(req.body.serviceCategories, data.masterCatalog),
        profile.serviceSubcategories || [],
        profile.customSubcategories || []
      );
    } else if (
      !onlyBasicProfile &&
      (profile.serviceSubcategories?.length || profile.customSubcategories?.length)
    ) {
      profile.serviceCategories = mergeProviderServiceCategories(
        profile.serviceCategories || [],
        profile.serviceSubcategories || [],
        profile.customSubcategories || []
      );
    }
    if (!Array.isArray(profile.serviceCategories)) profile.serviceCategories = [];
    if (!Array.isArray(profile.serviceSubcategories)) profile.serviceSubcategories = [];
    if (!Array.isArray(profile.customSubcategories)) profile.customSubcategories = [];
    if (
      !onlyBasicProfile &&
      !profile.serviceCategories.length &&
      !profile.serviceSubcategories.length &&
      !profile.customSubcategories.length
    ) {
      return res.status(400).json({
        error:
          'Оберіть категорію, підкатегорію з каталогу або додайте свою підкатегорію',
      });
    }

    if (!profile.createdAt) profile.createdAt = new Date().toISOString();

    let remoteOk = false;
    let remoteMissing = false;
    try {
      const saved = await upsertProviderProfile(user.id, profile);
      remoteOk = Boolean(saved?.ok);
      remoteMissing = Boolean(saved?.missing);
      if (!saved?.ok && saved?.error) {
        console.warn('[profile] supabase profile:', saved.error.message || saved.error);
      }
    } catch (e) {
      console.warn('[profile] supabase profile:', e.message);
      return res.status(500).json({ error: 'Не вдалося зберегти профіль' });
    }

    let localOk = false;
    try {
      await fsPromises.writeFile(DATA_FILE, JSON.stringify(ensureDataShape(data), null, 2), 'utf8');
      localOk = true;
    } catch (e) {
      console.warn('[profile] local skip:', e.message);
    }

    invalidateReadDataCache();

    // On Vercel local disk is ephemeral — Supabase must succeed for the rename to stick.
    if (!remoteOk && (process.env.VERCEL || !localOk)) {
      return res.status(503).json({
        error: remoteMissing
          ? 'Немає таблиці provider_profiles у Supabase. Виконайте міграцію 010/013.'
          : 'Не вдалося зберегти профіль. Перевірте доступ Supabase до provider_profiles (RLS / SERVICE_ROLE_KEY).',
      });
    }

    const fullUser = (await readUsers()).find((u) => u.id === user.id) || user;
    let telegramId = fullUser.telegramId || null;
    if (fullUser.phone && !telegramId) {
      telegramId = await getTelegramIdForPhone(fullUser.phone);
    }
    res.json({
      ok: true,
      profile,
      warning: phoneWarning || undefined,
      account: {
        phone: fullUser.phone || profile.phone || '',
        telegramLinked: Boolean(telegramId),
        telegramLinkedAt: fullUser.telegramLinkedAt || null,
      },
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Помилка оновлення профілю' });
  }
});

app.get('/api/provider/import/template', requireAuth, requireProvider, (_req, res) => {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="mapfix-locations-template.csv"');
  res.send('\uFEFF' + PROVIDER_IMPORT_TEMPLATE_CSV);
});

app.get('/api/provider/places/search', requireAuth, requireProvider, async (req, res) => {
  try {
    if (!process.env.GOOGLE_PLACES_API_KEY && !process.env.GOOGLE_MAPS_API_KEY) {
      return res.status(503).json({
        ok: false,
        error: 'places_not_configured',
        message: 'Додайте GOOGLE_PLACES_API_KEY у Vercel для пошуку місць Google',
      });
    }
    const places = await searchGooglePlacesText({
      query: req.query.q,
      lat: req.query.lat != null ? Number(req.query.lat) : undefined,
      lng: req.query.lng != null ? Number(req.query.lng) : undefined,
    });
    res.json({ ok: true, places });
  } catch (err) {
    console.error('[GET /api/provider/places/search]', err);
    clientError(res, 400, err, 'Помилка пошуку Google');
  }
});

app.get('/api/provider/places/details', requireAuth, requireProvider, async (req, res) => {
  try {
    if (!process.env.GOOGLE_PLACES_API_KEY && !process.env.GOOGLE_MAPS_API_KEY) {
      return res.status(503).json({
        ok: false,
        error: 'places_not_configured',
        message: 'Додайте GOOGLE_PLACES_API_KEY у Vercel',
      });
    }
    const place = await fetchGooglePlaceDetails({ placeId: req.query.placeId });
    res.json({ ok: true, place });
  } catch (err) {
    console.error('[GET /api/provider/places/details]', err);
    clientError(res, 400, err, 'Помилка деталей місця');
  }
});

app.post('/api/provider/import/place', requireAuth, requireProvider, async (req, res) => {
  try {
    const user = getSessionUser(req);
    const cat = String(req.body.cat || '').trim();
    if (!cat) return res.status(400).json({ error: 'Оберіть категорію Mapfix' });

    let place = req.body.place;
    if (!place && req.body.placeId) {
      place = await fetchGooglePlaceDetails({ placeId: req.body.placeId });
    }
    if (!place?.title || !Number.isFinite(Number(place.lat)) || !Number.isFinite(Number(place.lng))) {
      return res.status(400).json({ error: 'Немає даних місця для імпорту' });
    }

    const loc = googlePlaceToLocation(place, { providerId: user.id, cat });
    const data = await readData();
    const merged = mergeLocations(data.mockLocations, [loc], { updateExisting: false, screening: 'block' });
    if (!merged.added.length) {
      return res.status(409).json({
        error: skippedPointMessage(merged.skipped),
        skipped: merged.skipped,
      });
    }
    const created = merged.locations.find((l) => l.id === merged.added[0]);
    created.providerId = user.id;
    data.mockLocations = merged.locations.map((l) =>
      l.id === created.id ? { ...l, providerId: user.id } : l
    );
    await persistLocationsPatch(data, [created]);
    res.status(201).json({ ok: true, location: created });
  } catch (err) {
    console.error('[POST /api/provider/import/place]', err);
    clientError(res, 500, err, 'Помилка імпорту місця');
  }
});

async function handleExcelImport(req, res, { asSystem = false } = {}) {
  try {
    const user = getSessionUser(req);
    const defaultCat = String(req.body.defaultCat || '').trim() || 'home';
    let rows = Array.isArray(req.body.rows) ? req.body.rows : null;
    if (!rows && req.body.csv) {
      rows = parseCsv(String(req.body.csv));
    }
    if (!rows || !rows.length) {
      return res.status(400).json({
        error:
          'Немає рядків. Колонки: maps_url АБО title,address,phone,working_hours,lat,lng,cat',
      });
    }

    const providerId = asSystem ? null : user.id;
    const { locations: incoming, errors } = await importExcelRowsToLocations(rows, {
      defaultCategory: defaultCat,
      providerId,
    });

    if (!incoming.length) {
      return res.status(400).json({
        error: 'Жодного валідного рядка',
        errors,
      });
    }

    const data = await readData();
    const active = activeLocations(data.mockLocations);
    const trash = trashedLocations(data.mockLocations);
    const merged = mergeLocations(active, incoming, {
      updateExisting: false,
      screening: asSystem ? 'strict' : 'block',
      allowReview: Boolean(req.body?.allowScreeningReview) && asSystem,
    });
    const created = merged.locations
      .filter((l) => merged.added.includes(l.id))
      .map((l) => ({
        ...l,
        providerId,
      }));
    data.mockLocations = [
      ...merged.locations.map((l) =>
        merged.added.includes(l.id) ? { ...l, providerId } : l
      ),
      ...trash,
    ];
    await persistLocationsPatch(data, created);
    res.status(201).json({
      ok: true,
      added: created.length,
      skipped: merged.skipped.length,
      locations: created,
      skippedDetails: merged.skipped,
      flagged: merged.flagged,
      errors,
    });
  } catch (err) {
    console.error('[POST /api/*/import/excel]', err);
    clientError(res, 500, err, 'Помилка імпорту Excel');
  }
}

app.post('/api/provider/import/excel', requireAuth, requireProviderOrAdmin, (req, res) =>
  handleExcelImport(req, res, { asSystem: false })
);

app.post('/api/admin/import/excel', requireAuth, requireAdmin, (req, res) =>
  handleExcelImport(req, res, { asSystem: true })
);

app.use(express.static(PUBLIC_DIR, {
  index: false,
  fallthrough: true,
  setHeaders(res, filePath) {
    // Static assets are not fingerprinted: short browser cache, longer CDN
    // cache (purged on every deploy). HTML stays uncached.
    if (/\.html?$/i.test(filePath)) return;
    res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=604800, stale-while-revalidate=2592000');
  },
}));

app.use((req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();
  if (req.path === '/api' || req.path.startsWith('/api/')) return next();
  sendHtmlNotFound(res);
});

app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  const status = Number(err.status || err.statusCode) || 500;
  const code = status >= 400 && status < 500 ? status : 500;
  logError('express', err, { method: req.method, path: req.path, status: code });
  const api = req.path === '/api' || req.path.startsWith('/api/');
  const message =
    code === 413 ? 'Завеликий запит' : code < 500 ? 'Некоректний запит' : 'Сталася помилка. Спробуйте ще раз.';
  if (api) {
    res.status(code).json({ error: message });
    return;
  }
  res.status(code).type('text/plain; charset=utf-8').send(message);
});

async function validateStartupData() {
  const data = await readData();
  const catalogCheck = validateCatalogHierarchy(data.masterCatalog);
  if (!catalogCheck.ok) {
    console.warn('[startup] Помилки каталогу:', catalogCheck.errors.slice(0, 5).join('; '));
  } else {
    console.log(
      `[startup] Каталог OK: ${catalogCheck.stats.cats} кат., ${catalogCheck.stats.subcats} підкат., ${catalogCheck.stats.services} послуг`
    );
  }
  const users = await readUsers();
  const badUsers = users.filter((u) => !ALL_KNOWN_ROLES.includes(u.role));
  if (badUsers.length) {
    console.warn('[startup] Невідомі ролі в Supabase (users):', badUsers.map((u) => u.login).join(', '));
  }
}

function attachTelegramClaimRuntime() {
  claimTelegram.attachRuntime({
    secret: JWT_SECRET,
    getPublicBaseUrl: claimTelegramApply.publicBaseUrl,
    phonesMatch,
    async getLocation(id) {
      const data = await readData();
      return findLocation(data, id);
    },
    async getLocations() {
      const data = await readData();
      return activeLocations(data.mockLocations);
    },
    transferCardToUser,
    openClaimReviewRequest: (args) => openClaimReviewRequest({ headers: { 'user-agent': 'MapFixTelegramClaim/1.0' }, body: {} }, args),
    promoteClientToProvider,
    upsertProviderProfile,
    async logFunnel(type, locationId, user) {
      await logClaimFunnel(
        {
          headers: { 'user-agent': 'MapFixTelegramClaim/1.0' },
          body: { path: '/telegram/claim', sid: String(user?.id || '') },
        },
        type,
        locationId,
        user
      );
    },
  });
}
attachTelegramClaimRuntime();

if (require.main === module) {
  const server = app.listen(PORT, async () => {
    console.log(`Mapfix: http://localhost:${PORT}`);
    console.log(`Вхід: http://localhost:${PORT}/login.html`);
    console.log(`Реєстрація: http://localhost:${PORT}/register.html`);
    console.log(`Підключити Telegram: http://localhost:${PORT}/link-telegram.html`);
    console.log(`Кабінет клієнта: http://localhost:${PORT}/client`);
    console.log(`Адмін-панель: http://localhost:${PORT}/admin`);
    try {
      await validateStartupData();
    } catch (err) {
      console.error('[startup] Помилка валідації:', err.message);
    }
    try {
      await backfillRelationalTables();
    } catch (err) {
      console.error('[startup] Перенесення в нові таблиці:', err.message);
    }
    try {
      await startTelegramBotRuntime();
    } catch (err) {
      console.error('[startup] Telegram runtime:', err.message);
    }
  });

  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      console.error(`\n[startup] Порт ${PORT} уже зайнятий іншим процесом.`);
      console.error('Спробуйте: npm.cmd start  (скрипт автоматично звільнить порт)');
      console.error(
        `Або вручну (PowerShell): Get-NetTCPConnection -LocalPort ${PORT} | Stop-Process -Id {OwningProcess} -Force\n`
      );
      process.exit(1);
    }
    console.error('[startup] Помилка сервера:', err.message);
    process.exit(1);
  });
} else if (process.env.VERCEL) {
  // Do not backfillRelationalTables() here. Every new isolate would select *
  // all locations again and undo the public catalog cache. Run that once
  // locally (npm start) or with MAPFIX_RUN_RELATIONAL_BACKFILL=1.
  if (process.env.MAPFIX_RUN_RELATIONAL_BACKFILL === '1') {
    backfillRelationalTables().catch((err) => {
      console.error('[vercel] Перенесення в нові таблиці:', err.message);
    });
  }
  if (isTelegramConfigured()) {
    startTelegramBotRuntime().catch((err) => {
      console.error('[vercel] Telegram runtime:', err.message);
    });
  }
}

module.exports = app;
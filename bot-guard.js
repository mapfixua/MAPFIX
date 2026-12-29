'use strict';

// Unknown scrapers are rate-limited on the public map. Search and link
// previews stay open: Google, Bing, Telegram, Facebook and the other
// preview agents below. Real browsers are not matched.

const WINDOW_MS = 10 * 60 * 1000;
const MAX = 30;
const hits = new Map();

const ALLOWED = [
  /googlebot/i,
  /google-inspectiontool/i,
  /adsbot-google/i,
  /mediapartners-google/i,
  /bingbot/i,
  /duckduckbot/i,
  /applebot/i,
  /telegrambot/i,
  /facebookexternalhit/i,
  /facebot/i,
  /twitterbot/i,
  /linkedinbot/i,
  /slackbot/i,
  /whatsapp/i,
  /viber/i,
  /discordbot/i,
  /pinterest(?:bot)?/i,
  /redditbot/i,
  /vkshare/i,
  /embedly/i,
];

const SCRAPER =
  /bot|spider|crawler|crawl|slurp|scrapy|wget|curl\/|python-requests|python-urllib|httpx|go-http-client|semrush|ahrefs|mj12bot|dotbot|petalbot|bytespider|gptbot|claudebot|ccbot|amazonbot|headless|libwww|okhttp|java\//i;

function isUnknownScraper(ua) {
  const text = String(ua || '').trim();
  if (!text) return true;
  if (ALLOWED.some((re) => re.test(text))) return false;
  return SCRAPER.test(text);
}

function isWatchedPath(path) {
  const value = String(path || '');
  if (value === '/' || value === '/sitemap.xml') return true;
  return (
    value.startsWith('/kyiv') ||
    value.startsWith('/kiev') ||
    value.startsWith('/p/') ||
    value === '/api/data' ||
    value.startsWith('/api/map/') ||
    value.startsWith('/api/locations/')
  );
}

function tooMany(ip) {
  const now = Date.now();
  if (hits.size > 5000) {
    for (const [key, bucket] of hits) {
      if (now - bucket.start > WINDOW_MS) hits.delete(key);
    }
  }
  let bucket = hits.get(ip);
  if (!bucket || now - bucket.start > WINDOW_MS) {
    bucket = { start: now, count: 0 };
    hits.set(ip, bucket);
  }
  bucket.count += 1;
  return bucket.count > MAX;
}

function scraperGuard(req, res, next) {
  if (process.env.NODE_ENV === 'test') return next();
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();
  if (!isWatchedPath(req.path)) return next();
  if (!isUnknownScraper(req.get('user-agent') || '')) return next();
  const ip = String(req.ip || req.headers['x-forwarded-for'] || '')
    .split(',')[0]
    .trim() || 'unknown';
  if (!tooMany(ip)) return next();
  res.set('Retry-After', '600');
  res.set('Cache-Control', 'no-store');
  return res.status(429).type('text/plain; charset=utf-8').send('Забагато запитів. Спробуйте пізніше.');
}

const ANALYTICS_BOT_PATHS = new Set([
  '/api/analytics/page',
  '/api/analytics/heartbeat',
  '/api/claim/funnel',
]);

const ANALYTICS_BOT_RE =
  /meta-webindexer|meta-externalagent|meta-externalads|googlebot|bingbot|gptbot|claudebot|bytespider|ahrefsbot|semrushbot|facebookexternalhit|telegrambot|crawler|spider|headlesschrome|lighthouse/i;

function isAnalyticsBot(ua) {
  const text = String(ua || '').trim();
  if (!text) return false;
  return ANALYTICS_BOT_RE.test(text);
}

function analyticsBotGuard(req, res, next) {
  if (req.method !== 'POST') return next();
  if (!ANALYTICS_BOT_PATHS.has(req.path)) return next();
  if (!isAnalyticsBot(req.get('user-agent') || '')) return next();
  res.set('Cache-Control', 'no-store');
  return res.status(204).end();
}

module.exports = {
  scraperGuard,
  analyticsBotGuard,
  isAnalyticsBot,
  isUnknownScraper,
  isWatchedPath,
  MAX,
  WINDOW_MS,
};

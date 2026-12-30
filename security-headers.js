'use strict';

/**
 * Security headers that still allow the map: Leaflet from unpkg, OSM and
 * Google tiles, Google fonts, Font Awesome, SheetJS in the admin, and the
 * Google / Apple sign-in frames. Inline scripts stay, because the pages
 * are not bundled.
 */
const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "base-uri 'self'",
  "object-src 'none'",
  "frame-ancestors 'self'",
  "form-action 'self'",
  "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://unpkg.com https://cdnjs.cloudflare.com https://cdn.sheetjs.com https://accounts.google.com https://appleid.cdn-apple.com https://www.googletagmanager.com https://www.google-analytics.com",
  "style-src 'self' 'unsafe-inline' https://accounts.google.com https://unpkg.com https://cdnjs.cloudflare.com https://fonts.googleapis.com",
  "font-src 'self' data: https://fonts.gstatic.com https://cdnjs.cloudflare.com",
  "img-src 'self' data: blob: https:",
  "connect-src 'self' https://tile.openstreetmap.org https://*.tile.openstreetmap.org https://*.supabase.co https://accounts.google.com https://appleid.apple.com https://www.google-analytics.com https://*.google-analytics.com https://www.googletagmanager.com https://*.googleapis.com",
  "frame-src https://accounts.google.com https://appleid.apple.com https://www.google.com",
  "worker-src 'self' blob:",
].join('; ');

function securityHeaders(req, res, next) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(self), geolocation=(self)');
  res.setHeader('X-DNS-Prefetch-Control', 'off');
  res.setHeader('Content-Security-Policy', CONTENT_SECURITY_POLICY);
  if (process.env.VERCEL || req.secure) {
    res.setHeader('Strict-Transport-Security', 'max-age=15552000');
  }
  next();
}

module.exports = { securityHeaders, CONTENT_SECURITY_POLICY };

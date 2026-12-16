'use strict';

/**
 * What the map draws from points already on the client.
 * Does not load cells, call the network, or read the database.
 *
 * No category: clusters only, until a close zoom and a small on-screen count.
 * Category chosen: individual pins from zoom 15, still capped so one screen
 * cannot fill with hundreds of markers.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.MapfixDensity = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const PIN_CAP = 120;

  function plan({ zoom, hasCategory, inViewCount } = {}) {
    const z = Number(zoom);
    const safeZoom = Number.isFinite(z) ? z : 0;
    const n = Math.max(0, Number(inViewCount) || 0);
    const closeEnough = safeZoom >= 16 || (Boolean(hasCategory) && safeZoom >= 15);
    const pins = closeEnough && n > 0 && n <= PIN_CAP;
    let maxClusterRadius = 40;
    if (safeZoom <= 12) maxClusterRadius = 90;
    else if (safeZoom < 15) maxClusterRadius = 60;
    return {
      pins,
      cap: PIN_CAP,
      disableClusteringAtZoom: pins ? safeZoom : 22,
      maxClusterRadius,
    };
  }

  return { plan, PIN_CAP };
});

        function loadStylesheet(href) {
            return new Promise((resolve) => {
                const exists = [...document.querySelectorAll('link[rel="stylesheet"]')].some(
                    (n) => (n.href || '').includes(href.split('/').slice(-2).join('/')) || n.href === href
                );
                if (exists) {
                    resolve();
                    return;
                }
                const link = document.createElement('link');
                link.rel = 'stylesheet';
                link.href = href;
                link.onload = () => resolve();
                link.onerror = () => resolve();
                document.head.appendChild(link);
            });
        }
        function loadScriptOnce(src) {
            return new Promise((resolve, reject) => {
                const exists = [...document.scripts].some((s) => s.src === src);
                if (exists && window.L) {
                    resolve();
                    return;
                }
                const el = document.createElement('script');
                el.src = src;
                el.async = true;
                el.onload = resolve;
                el.onerror = () => reject(new Error('Не вдалося завантажити карту'));
                document.head.appendChild(el);
            });
        }
        function loadLeafletBundle() {
            if (window.__leafletReady) return window.__leafletReady;
            window.__leafletReady = (async () => {
                await Promise.all([
                    loadStylesheet('https://unpkg.com/leaflet@1.9.4/dist/leaflet.css'),
                    loadStylesheet('https://unpkg.com/leaflet.markercluster@1.5.3/dist/MarkerCluster.css'),
                ]);
                if (!window.L) {
                    await loadScriptOnce('https://unpkg.com/leaflet@1.9.4/dist/leaflet.js');
                }
                if (!window.L?.markerClusterGroup) {
                    await loadScriptOnce(
                        'https://unpkg.com/leaflet.markercluster@1.5.3/dist/leaflet.markercluster.js'
                    );
                }
            })();
            return window.__leafletReady;
        }
        const leafletReady = loadLeafletBundle();

        function mergeTaxonomyCatalog(base, tax) {
            const out = {};
            const src = base || {};
            Object.keys(src).forEach((key) => {
                const cat = src[key] || {};
                out[key] = Object.assign({}, cat, { subcats: Object.assign({}, cat.subcats || {}) });
            });
            const extra = (tax && tax.categories) || {};
            Object.keys(extra).forEach((key) => {
                const patch = extra[key] || {};
                if (!out[key]) {
                    out[key] = { name: patch.name || key, icon: patch.icon || '', subcats: {} };
                } else {
                    out[key] = Object.assign({}, out[key], { subcats: Object.assign({}, out[key].subcats || {}) });
                }
                Object.keys(patch.subcats || {}).forEach((subKey) => {
                    const sub = patch.subcats[subKey] || {};
                    const prev = out[key].subcats[subKey];
                    if (!prev) {
                        out[key].subcats[subKey] = {
                            name: sub.name || subKey,
                            tags: Array.isArray(sub.tags) ? sub.tags.slice() : [],
                            items: Array.isArray(sub.items) ? sub.items.slice() : [],
                        };
                        return;
                    }
                    const tags = (prev.tags || []).concat(sub.tags || []);
                    out[key].subcats[subKey] = Object.assign({}, prev, { tags: Array.from(new Set(tags)) });
                });
            });
            return out;
        }

        async function loadCatalogData() {
            const taxonomyPromise = fetch('/taxonomy.json')
                .then((res) => (res.ok ? res.json() : null))
                .catch(() => null);
            let lastErr;
            for (let attempt = 0; attempt < 3; attempt++) {
                try {
                    const res = await fetch('/api/data?points=0', { credentials: 'same-origin' });
                    if (!res.ok) throw new Error('Не вдалося завантажити каталог');
                    const data = await res.json();
                    window.masterCatalog = data.masterCatalog || {};
                    if (!Array.isArray(window.mockLocations)) window.mockLocations = [];
                    window.providerProfiles = data.providerProfiles || {};
                    window.catalogClicks = data.catalogClicks || {};
                    const taxonomy = await taxonomyPromise;
                    window.__mapfixTaxonomy = taxonomy || null;
                    if (taxonomy) window.masterCatalog = mergeTaxonomyCatalog(window.masterCatalog, taxonomy);
                    return;
                } catch (err) {
                    lastErr = err;
                    await new Promise((r) => setTimeout(r, 500 * (attempt + 1)));
                }
            }
            throw lastErr || new Error('Не вдалося завантажити каталог');
        }

        document.addEventListener("DOMContentLoaded", async () => {
            function metaContent(attr, key) {
                return document.head.querySelector(`meta[${attr}="${key}"]`)?.getAttribute('content') || '';
            }
            function currentPathWithPage() {
                const path = window.location.pathname.replace(/\/+$/, '') || '/';
                const raw = new URLSearchParams(window.location.search).get('page') || '';
                if (/^[1-9]\d*$/.test(raw) && raw !== '1') return `${path}?page=${raw}`;
                return path;
            }
            // Знімок серверного head. Клієнт не замінює title, description, canonical і h1,
            // доки ви самі не зміните шлях. Інакше «Манікюр на Коцюбинському» стає
            // назвою категорії, а canonical ?page=2 вказує на першу сторінку.
            const serverHead = {
                path: currentPathWithPage(),
                title: document.title,
                description: metaContent('name', 'description'),
                keywords: metaContent('name', 'keywords'),
                ogTitle: metaContent('property', 'og:title'),
                ogDescription: metaContent('property', 'og:description'),
                ogUrl: metaContent('property', 'og:url'),
                twTitle: metaContent('name', 'twitter:title'),
                twDescription: metaContent('name', 'twitter:description'),
                canonical: document.querySelector('link[rel="canonical"]')?.getAttribute('href') || '',
                h1: document.getElementById('navTitle')?.textContent || '',
            };
            let seoListingTouched = false;
            await leafletReady;
            // Paint map tiles after Leaflet is loaded — CSS/JS no longer block first paint.
            const map = L.map('map', { zoomControl: false }).setView([50.49, 30.33], 14);
            // Same steps as map-cells.js. Screen cells, plus a margin, then more on pan.
            const MAP_CELL_LAT = 0.02;
            const MAP_CELL_LNG = 0.03;
            function mapCellIdsForBounds(south, west, north, east) {
                let s = Number(south);
                let w = Number(west);
                let n = Number(north);
                let e = Number(east);
                if (![s, w, n, e].every(Number.isFinite)) return [];
                if (s > n) { const t = s; s = n; n = t; }
                if (w > e) { const t = w; w = e; e = t; }
                const i0 = Math.floor(s / MAP_CELL_LAT);
                const i1 = Math.floor(n / MAP_CELL_LAT);
                const j0 = Math.floor(w / MAP_CELL_LNG);
                const j1 = Math.floor(e / MAP_CELL_LNG);
                const rows = i1 - i0 + 1;
                const cols = j1 - j0 + 1;
                if (rows < 1 || cols < 1 || rows * cols > 200) return null;
                const ids = [];
                for (let i = i0; i <= i1; i += 1) {
                    for (let j = j0; j <= j1; j += 1) ids.push(i + '_' + j);
                }
                return ids;
            }
            function mergeMapLocations(rows) {
                const byId = new Map((window.mockLocations || []).map((loc) => [loc.id, loc]));
                (rows || []).forEach((row) => {
                    if (!row || !row.id) return;
                    byId.set(row.id, Object.assign(byId.get(row.id) || {}, row));
                });
                window.mockLocations = Array.from(byId.values());
            }
            function needsCityIndex() {
                return Boolean(
                    State.area || State.category || State.subcategory || State.service || State.locationSearchQuery
                );
            }
            function ensureCityIndex() {
                if (window.__mapIndexLoaded) return Promise.resolve();
                if (window.__mapIndexPromise) return window.__mapIndexPromise;
                window.__mapIndexPromise = fetch('/api/map/index.json', { credentials: 'same-origin' })
                    .then((res) => (res.ok ? res.json() : Promise.reject(new Error('index'))))
                    .then((data) => {
                        mergeMapLocations(data.locations || []);
                        window.__mapIndexLoaded = true;
                        try { syncUI(); } catch (_) {}
                    })
                    .catch(() => {
                        window.__mapIndexPromise = null;
                    });
                return window.__mapIndexPromise;
            }
            function loadMapTiles() {
                if (window.__mapIndexLoaded || !map.getBounds) return Promise.resolve();
                if (!window.__loadedMapCells) window.__loadedMapCells = new Set();
                if (!window.__pendingMapCells) window.__pendingMapCells = new Set();
                const bounds = map.getBounds().pad(0.35);
                const allIds = mapCellIdsForBounds(
                    bounds.getSouth(),
                    bounds.getWest(),
                    bounds.getNorth(),
                    bounds.getEast()
                );
                if (!allIds) return ensureCityIndex();
                const ids = allIds.filter((id) => !window.__loadedMapCells.has(id) && !window.__pendingMapCells.has(id));
                if (!ids.length) return Promise.resolve();
                ids.forEach((id) => window.__pendingMapCells.add(id));
                const url = '/api/map/cells?ids=' + ids.join(',');
                return fetch(url, { credentials: 'same-origin' })
                    .then((res) => (res.ok ? res.json() : null))
                    .then((data) => {
                        ids.forEach((id) => {
                            window.__pendingMapCells.delete(id);
                            window.__loadedMapCells.add(id);
                        });
                        const rows = [];
                        Object.keys((data && data.cells) || {}).forEach((key) => {
                            const list = data.cells[key];
                            if (Array.isArray(list)) rows.push.apply(rows, list);
                        });
                        mergeMapLocations(rows);
                        try { syncMapMarkers(); } catch (_) {}
                    })
                    .catch(() => {
                        ids.forEach((id) => window.__pendingMapCells.delete(id));
                    });
            }
            function scheduleMapTiles() {
                clearTimeout(scheduleMapTiles.timer);
                scheduleMapTiles.timer = setTimeout(() => { loadMapTiles(); }, 160);
            }
            map.on('moveend', scheduleMapTiles);
            scheduleMapTiles();
            let userDraggedMap = false;
            let fitMarkersOnSync = true;
            map.on('dragstart', () => { userDraggedMap = true; });
            map.on('moveend', () => {
                if (!userDraggedMap) return;
                userDraggedMap = false;
                const here = document.getElementById('uxSearchHere');
                if (here) here.hidden = false;
            });
            map.on('zoomend', () => {
                if (typeof refreshMapDensity === 'function') refreshMapDensity();
            });
            // ODbL: OSM tiles and imported OSM points need the visible credit.
            L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
                attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors',
            }).addTo(map);

            function clusterIcon(cluster) {
                const count = cluster.getChildCount();
                const tier = count >= 25 ? 'lg' : count >= 10 ? 'md' : 'sm';
                const size = tier === 'lg' ? 50 : tier === 'md' ? 42 : 34;
                return L.divIcon({
                    html: `<div class="mapfix-cluster mapfix-cluster--${tier}"><span>${count}</span></div>`,
                    className: 'mapfix-cluster-wrap',
                    iconSize: [size, size],
                    iconAnchor: [size / 2, size / 2],
                });
            }

            const markersLayer = L.markerClusterGroup({
                // Wider radius at city zoom so the map stays readable before a category is chosen
                maxClusterRadius: (zoom) => (zoom < 12 ? 80 : zoom < 14 ? 56 : 40),
                spiderfyOnMaxZoom: true,
                disableClusteringAtZoom: 16,
                showCoverageOnHover: false,
                zoomToBoundsOnClick: true,
                chunkedLoading: true,
                animate: true,
                iconCreateFunction: clusterIcon,
            });
            map.addLayer(markersLayer);

            const KOTSIUBYNSKE_CENTER = { lat: 50.49, lng: 30.33 };
            const KOTSIUBYNSKE_ZOOM = 14;
            const NEAR_ME_RADIUS_KM = 3;
            const KYIV_CENTER = { lat: 50.4501, lng: 30.5234 };
            const KYIV_ZOOM = 11;
            const DEFAULT_CENTER = KOTSIUBYNSKE_CENTER;
            const USER_FOCUS_ZOOM = 13;
            const MAPFIX_AREAS = {
                sviatoshyn: { key: 'sviatoshyn', name: 'Святошин', on: 'Святошині', lat: 50.4574, lng: 30.3553, zoom: 13, radiusKm: 2 },
                svyatoshyn: { key: 'sviatoshyn', name: 'Святошин', on: 'Святошині', lat: 50.4574, lng: 30.3553, zoom: 13, radiusKm: 2 },
                borshchahivka: { key: 'borshchahivka', name: 'Борщагівка', on: 'Борщагівці', lat: 50.4378, lng: 30.338, zoom: 13, radiusKm: 3.5 },
                borschagivka: { key: 'borshchahivka', name: 'Борщагівка', on: 'Борщагівці', lat: 50.4378, lng: 30.338, zoom: 13, radiusKm: 3.5 },
                akademmistechko: { key: 'akademmistechko', name: 'Академмістечко', on: 'Академмістечку', lat: 50.4655, lng: 30.355, zoom: 14, radiusKm: 1.5 },
                kotsiubynske: { key: 'kotsiubynske', name: 'Коцюбинське', on: 'Коцюбинському', at: 'у Коцюбинському', lat: 50.4906, lng: 30.3347, zoom: 14, radiusKm: 3 },
                kotsyubynske: { key: 'kotsiubynske', name: 'Коцюбинське', on: 'Коцюбинському', at: 'у Коцюбинському', lat: 50.4906, lng: 30.3347, zoom: 14, radiusKm: 3 },
                kotsiubinske: { key: 'kotsiubynske', name: 'Коцюбинське', on: 'Коцюбинському', at: 'у Коцюбинському', lat: 50.4906, lng: 30.3347, zoom: 14, radiusKm: 3 },
                vynohradar: { key: 'vynohradar', name: 'Виноградар', on: 'Виноградарі', lat: 50.509, lng: 30.424, zoom: 14, radiusKm: 2 },
            };
            // Keep in sync with AREA_RADIUS_KM / AREA_ADDRESS_RE in seo.js.
            // борщагівк/борщагівц is the locality (Борщагівка, на Борщагівці), not вул. Борщагівська.
            const AREA_ADDRESS_RE = {
                sviatoshyn: /святошин/i,
                borshchahivka: /борщагів(?:к|ц)/i,
                akademmistechko: /академмістеч/i,
                kotsiubynske: /коцюбин/i,
                vynohradar: /виноградар/i,
            };
            const AREA_KEYS = ['sviatoshyn', 'borshchahivka', 'akademmistechko', 'kotsiubynske', 'vynohradar'];

            const State = { 
                category: null, 
                subcategory: null, 
                service: null, 
                selectedLocation: null,
                detailMode: null,
                area: null,
                userCoords: { ...DEFAULT_CENTER },
                geoReady: false,
                onlyOpen: false,
                onlyPhone: false,
                onlyPrice: false,
                onlyRated: false,
                sortType: 'distance',
                radiusKm: null,
                nearMe: false,
                focusPlace: null,
                focusKey: '',
                searchBounds: null,
                formRatingScore: 5,
                currentUser: null,
                favoriteIds: new Set(),
                masterShareLocationId: null,
                locationSearchQuery: '',
                aiSuggestions: [],
                viewLock: null,
            };
            
            let userMarkerInstance = null;
            const geoBtn = document.getElementById('geo-btn');

            function calculateDistance(lat1, lon1, lat2, lon2) {
                const R = 6371;
                const dLat = (lat2 - lat1) * Math.PI / 180;
                const dLon = (lon2 - lon1) * Math.PI / 180;
                const a = Math.sin(dLat/2) * Math.sin(dLat/2) +
                          Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLon/2) * Math.sin(dLon/2);
                return R * (2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a)));
            }

            function drawUserMarker() {
                if (!State.geoReady) return;
                if (userMarkerInstance) map.removeLayer(userMarkerInstance);
                userMarkerInstance = L.marker([State.userCoords.lat, State.userCoords.lng], {
                    icon: L.divIcon({
                        className: 'user-location-marker-wrap',
                        html: '<div class="user-location-marker" aria-hidden="true"></div>',
                        iconSize: [18, 18],
                        iconAnchor: [9, 9],
                    }),
                    zIndexOffset: 1200,
                    interactive: false,
                    keyboard: false,
                }).addTo(map);
            }

            function resolveMapArea(raw) {
                return MAPFIX_AREAS[String(raw || '').toLowerCase().trim()] || null;
            }

            function areaPlaceName() {
                const a = MAPFIX_AREAS[State.area];
                return a ? a.name : '';
            }

            function cityScopeTitle() {
                const a = MAPFIX_AREAS[State.area];
                if (!a) return ' у Києві';
                return ' ' + (a.at || 'на ' + (a.on || a.name));
            }

            function applyMapArea(area) {
                if (!area) return;
                State.area = area.key;
                State.searchBounds = null;
                State.focusPlace = null;
                State.focusKey = '';
                map.setView([area.lat, area.lng], area.zoom, { animate: true });
            }

            function shouldAutoCenterOnUser() {
                if (State.viewLock) return false;
                if (State.selectedLocation) return false;
                return !State.category && !State.subcategory && !State.service && !State.locationSearchQuery && !State.area;
            }

            let nearCircle = null;

            function setNearMeMode(on) {
                State.nearMe = Boolean(on);
                if (geoBtn) {
                    geoBtn.classList.toggle('active', State.nearMe);
                    geoBtn.setAttribute('aria-pressed', State.nearMe ? 'true' : 'false');
                }
                if (nearCircle) {
                    map.removeLayer(nearCircle);
                    nearCircle = null;
                }
                if (State.nearMe && State.geoReady) {
                    const nearKm = State.radiusKm || NEAR_ME_RADIUS_KM;
                    nearCircle = L.circle([State.userCoords.lat, State.userCoords.lng], {
                        radius: nearKm * 1000,
                        color: '#12c4b5',
                        weight: 2,
                        fillColor: '#12c4b5',
                        fillOpacity: 0.08,
                        interactive: false,
                    }).addTo(map);
                }
            }

            function focusNearMe() {
                const ll = L.latLng(State.userCoords.lat, State.userCoords.lng);
                const nearKm = State.radiusKm || NEAR_ME_RADIUS_KM;
                const bounds = typeof ll.toBounds === 'function'
                    ? ll.toBounds(nearKm * 2000)
                    : L.latLngBounds([
                        [State.userCoords.lat - 0.03, State.userCoords.lng - 0.04],
                        [State.userCoords.lat + 0.03, State.userCoords.lng + 0.04],
                    ]);
                map.fitBounds(bounds, { padding: [28, 28], animate: true, maxZoom: 16 });
            }

            function showWholeKyiv() {
                State.viewLock = 'kyiv';
                State.searchBounds = null;
                State.focusPlace = null;
                State.focusKey = '';
                setNearMeMode(false);
                const here = document.getElementById('uxSearchHere');
                if (here) here.hidden = true;
                map.setView([KYIV_CENTER.lat, KYIV_CENTER.lng], KYIV_ZOOM, { animate: true });
                try { syncMapMarkers(); } catch (_) {}
            }

            (function bootMapFromUrl() {
                const boot = window.__MAPFIX_LANDING || {};
                const parts = window.location.pathname.split('/').filter(Boolean);
                const params = new URLSearchParams(window.location.search);
                if (parts[0] === 'p' && parts[1]) State.viewLock = 'place';
                const latRaw = params.get('lat');
                const lngRaw = params.get('lng');
                const lat = Number(latRaw);
                const lng = Number(lngRaw);
                if (
                    latRaw != null &&
                    lngRaw != null &&
                    latRaw !== '' &&
                    lngRaw !== '' &&
                    Number.isFinite(lat) &&
                    Number.isFinite(lng) &&
                    Math.abs(lat) <= 90 &&
                    Math.abs(lng) <= 180
                ) {
                    const zoomRaw = params.get('zoom') || params.get('z');
                    const zoomNum = Number(zoomRaw);
                    const zoom = zoomRaw && Number.isFinite(zoomNum) ? Math.min(18, Math.max(3, zoomNum)) : KOTSIUBYNSKE_ZOOM;
                    State.viewLock = 'url';
                    map.setView([lat, lng], zoom, { animate: false });
                    return;
                }
                const qArea = params.get('area');
                const pathArea = ((parts[0] === 'kyiv' || parts[0] === 'kiev') && resolveMapArea(parts[1]))
                    ? parts[1]
                    : null;
                const area = resolveMapArea(boot.area || qArea || pathArea);
                if (area) applyMapArea(area);
            })();

            function setUserLocation(lat, lng, { center = false, zoom = USER_FOCUS_ZOOM } = {}) {
                State.userCoords = { lat: Number(lat), lng: Number(lng) };
                State.geoReady = true;
                drawUserMarker();
                if (State.nearMe) setNearMeMode(true);
                if (center) {
                    if (State.nearMe) focusNearMe();
                    else map.setView([State.userCoords.lat, State.userCoords.lng], zoom, { animate: true });
                }
                if (State.nearMe) {
                    try { syncMapMarkers(); } catch (_) {}
                }
                if (State.service || State.locationSearchQuery) {
                    try { renderLocationList(); } catch (_) {}
                }
            }

            function locateUser({ center = true, fromButton = false } = {}) {
                if (!navigator.geolocation) {
                    State.nearMe = false;
                    try { setNearMeMode(false); } catch (_) {}
                    if (fromButton) alert('Геолокація не підтримується цим браузером');
                    return;
                }
                if (geoBtn) geoBtn.classList.add('locating');
                navigator.geolocation.getCurrentPosition(
                    (pos) => {
                        if (geoBtn) geoBtn.classList.remove('locating');
                        setUserLocation(pos.coords.latitude, pos.coords.longitude, {
                            center: fromButton ? true : center && shouldAutoCenterOnUser(),
                            zoom: USER_FOCUS_ZOOM,
                        });
                    },
                    (err) => {
                        if (geoBtn) geoBtn.classList.remove('locating');
                        State.nearMe = false;
                        try { setNearMeMode(false); } catch (_) {}
                        try { syncMapMarkers(); } catch (_) {}
                        console.warn('[geo]', err && err.message ? err.message : err);
                        if (fromButton) {
                            const denied = err && err.code === 1;
                            alert(
                                denied
                                    ? 'Доступ до геолокації заборонено. Дозвольте його в налаштуваннях браузера.'
                                    : 'Не вдалося визначити місцезнаходження. Спробуйте ще раз.'
                            );
                        }
                    },
                    {
                        enableHighAccuracy: true,
                        timeout: 12000,
                        maximumAge: 30000,
                    }
                );
            }

            if (geoBtn) {
                geoBtn.addEventListener('click', () => {
                    State.viewLock = 'near';
                    State.nearMe = true;
                    locateUser({ center: true, fromButton: true });
                });
            }
            document.getElementById('kyiv-btn')?.addEventListener('click', showWholeKyiv);

            async function refreshMapData() {
                await loadCatalogData();
                syncUI();
                if (State.service) {
                    renderLocationList();
                }
                syncMapMarkers();
            }

            const GUEST_FAV_KEY = 'mf_guest_favs';
            const GUEST_FAV_MAX = 30;

            function guestFavId(value) {
                const id = String(value || '').trim();
                if (!id || id.length > 80 || !/^[\w.-]+$/.test(id)) return '';
                return id;
            }

            function readGuestFavs() {
                try {
                    const raw = JSON.parse(localStorage.getItem(GUEST_FAV_KEY) || '[]');
                    if (!Array.isArray(raw)) return [];
                    const ids = [];
                    for (const item of raw) {
                        const id = guestFavId(item);
                        if (!id || ids.includes(id)) continue;
                        ids.push(id);
                        if (ids.length >= GUEST_FAV_MAX) break;
                    }
                    return ids;
                } catch (_) {
                    return [];
                }
            }

            function writeGuestFavs(ids) {
                try {
                    const next = [];
                    for (const item of ids || []) {
                        const id = guestFavId(item);
                        if (!id || next.includes(id)) continue;
                        next.push(id);
                        if (next.length >= GUEST_FAV_MAX) break;
                    }
                    if (!next.length) localStorage.removeItem(GUEST_FAV_KEY);
                    else localStorage.setItem(GUEST_FAV_KEY, JSON.stringify(next));
                } catch (_) {}
            }

            async function mergeGuestFavorites() {
                const ids = readGuestFavs();
                if (!ids.length) return;
                const remaining = [];
                for (const locationId of ids) {
                    try {
                        const res = await fetch('/api/client/favorites', {
                            method: 'POST',
                            credentials: 'same-origin',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ locationId }),
                        });
                        if (!res.ok && res.status !== 404 && res.status !== 400) remaining.push(locationId);
                    } catch (_) {
                        remaining.push(locationId);
                    }
                }
                writeGuestFavs(remaining);
            }

            function paintFavoriteState(locationId) {
                const on = State.favoriteIds.has(locationId);
                document.querySelectorAll('[data-fav-for]').forEach((btn) => {
                    if (btn.getAttribute('data-fav-for') !== locationId) return;
                    btn.classList.toggle('active', on);
                    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
                    if (btn.getAttribute('data-fav-compact') === '1') {
                        btn.textContent = on ? '★' : '☆';
                        btn.setAttribute('aria-label', on ? 'Прибрати з обраного' : 'Зберегти в обране');
                    } else {
                        btn.textContent = on ? '★ Обране' : '☆ В обране';
                    }
                });
            }

            async function loadSession() {
                State.favoriteIds = new Set(readGuestFavs());
                try {
                    const meRes = await fetch('/api/me', { credentials: 'same-origin', cache: 'no-store' });
                    const me = await meRes.json();
                    if (me.loggedIn) {
                        State.currentUser = me.user;
                        if (me.user.role === 'client') {
                            await mergeGuestFavorites();
                            const favRes = await fetch('/api/client/favorites', { credentials: 'same-origin', cache: 'no-store' });
                            const favData = await favRes.json();
                            if (favRes.ok) {
                                State.favoriteIds = new Set(favData.locationIds || []);
                            }
                        } else {
                            State.favoriteIds = new Set();
                        }
                    }
                } catch (_) {}
            }

            try {
                await Promise.all([loadCatalogData(), loadSession()]);
            } catch (err) {
                console.error(err);
                const banner = document.getElementById('dataLoadBanner');
                if (banner) banner.classList.add('show');
                document.getElementById('dataLoadRetryBtn')?.addEventListener('click', () => {
                    location.reload();
                });
                return;
            }

            const userMenu = document.getElementById('userMenu');
            const profileBtn = document.getElementById('profileBtn');
            const googleImportModal = document.getElementById('googleImportModal');
            const googleImportPreview = document.getElementById('googleImportPreview');
            const googleImportMessage = document.getElementById('googleImportMessage');
            let googleImportData = null;

            // Imported OSM cards carry «© OpenStreetMap contributors: https://www.openstreetmap.org/node/123»
            // in their text. Show the credit with a link to the source object (ODbL attribution).
            function aboutTextHtml(value) {
                const text = String(value || '');
                const m = text.match(/https:\/\/www\.openstreetmap\.org\/(node|way|relation)\/(\d+)/);
                if (!m) return escapeHtml(text);
                const url = `https://www.openstreetmap.org/${m[1]}/${m[2]}`;
                const rest = escapeHtml(text.replace(m[0], '').replace(/[:\s]+$/, '').trim());
                return `${rest} <a href="${url}" target="_blank" rel="noopener noreferrer">OpenStreetMap</a>`;
            }

            function escapeHtml(value) {
                return String(value ?? '').replace(/[&<>"']/g, (char) => ({
                    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
                }[char]));
            }

            /** Display price: "1 200 грн", without kopeks. */
            function isFreePrice(raw) {
                const s = String(raw || '').trim();
                if (!s) return false;
                if (/безкоштовн|безплатн|\bfree\b/i.test(s)) return true;
                const digits = s.replace(/[^\d]/g, '');
                return digits !== '' && Number(digits) === 0;
            }

            function formatDisplayPrice(raw) {
                const s = String(raw || '').trim();
                if (!s) return '';
                if (isFreePrice(s)) return 'Безкоштовно';
                if (/уточн/i.test(s) || /домовлен/i.test(s)) return s;
                const range = s
                    .replace(/\s+/g, ' ')
                    .match(/^від\s+(\d[\d ]*)\s+до\s+(\d[\d ]*)(?:\s*грн\.?)?$/i);
                if (range) {
                    const group = (rawDigits) =>
                        String(rawDigits).replace(/\s/g, '').replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
                    return `від ${group(range[1])} до ${group(range[2])} грн`;
                }
                const compact = s.replace(/\s/g, '');
                const m = compact.match(/(\d+)/);
                if (!m) return s;
                const formatted = m[1].replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
                const prefix = /^від\s*/i.test(s) ? 'від ' : '';
                return `${prefix}${formatted} грн`;
            }

            function getTelegramUsername(loc) {
                const raw =
                    loc?.importMeta?.telegramUsername ||
                    loc?.telegramUsername ||
                    loc?.telegram ||
                    '';
                return String(raw).replace(/^@/, '').trim();
            }

            function ratingStarsHtml(score) {
                const n = Math.max(0, Math.min(5, Math.round(Number(score) || 0)));
                return (
                    '<span class="profile-stars" aria-hidden="true">' +
                    '★'.repeat(n) +
                    '☆'.repeat(5 - n) +
                    '</span>'
                );
            }

            /** Same predicate as mapfixReviews() in seo.js: a Google import is not a MapFix review. */
            function isMapfixReview(rev) {
                if (!rev || typeof rev !== 'object') return false;
                const source = String(rev.source || '').toLowerCase();
                if (source && source !== 'mapfix') return false;
                const collectedHere = source === 'mapfix' || Boolean(rev.userId) || Boolean(rev.createdAt);
                if (!collectedHere) return false;
                const rating = Number(rev.rating);
                const text = String(rev.text || '').trim();
                return text.length >= 3 && Number.isFinite(rating) && rating > 0 && rating <= 5;
            }

            function splitCardReviews(loc) {
                const own = [];
                const google = [];
                const reviews = Array.isArray(loc?.reviews) ? loc.reviews : [];
                for (const rev of reviews) {
                    if (!rev || typeof rev !== 'object') continue;
                    if (String(rev.source || '').toLowerCase() === 'google_maps') google.push(rev);
                    else if (isMapfixReview(rev)) own.push(rev);
                }
                return { own, google };
            }

            function showsGoogleRating(loc, own) {
                if (own.length) return false;
                const count = Number(loc?.reviewsCount) || 0;
                if (count <= 0) return false;
                const reviews = Array.isArray(loc?.reviews) ? loc.reviews : [];
                if (!reviews.length) return true;
                if (reviews.some((rev) => String(rev?.source || '').toLowerCase() === 'google_maps')) return true;
                if (loc?.googlePlaceId || loc?.importMeta?.placeId || loc?.importMeta?.mapsUrl) return true;
                return false;
            }

            function cardRatingRowHtml(loc) {
                const split = splitCardReviews(loc);
                if (split.own.length) {
                    const avg = split.own.reduce((sum, rev) => sum + Number(rev.rating), 0) / split.own.length;
                    const score = (Math.round(avg * 10) / 10).toFixed(1);
                    return `<div class="profile-rating-row"><span>${score}</span>${ratingStarsHtml(avg)}<span class="reviews-count">(${split.own.length} на MapFix)</span></div>`;
                }
                if (showsGoogleRating(loc, split.own)) {
                    const score = Number(loc.rating || 0).toFixed(1);
                    return `<div class="profile-rating-row profile-rating-google"><span>${score}</span>${ratingStarsHtml(loc.rating)}<span class="reviews-count">Оцінка в Google</span></div>`;
                }
                if ((Number(loc?.reviewsCount) || 0) > 0) {
                    const score = Number(loc.rating || 0).toFixed(1);
                    return `<div class="profile-rating-row"><span>${score}</span>${ratingStarsHtml(loc.rating)}</div>`;
                }
                return `<div class="profile-rating-row"><span class="profile-new-badge">Новий на MapFix</span></div>`;
            }

            function cardReviewsTitle(loc, split) {
                const imported = Number(loc?.reviewsCount) || 0;
                if (split.own.length) return `Відгуки на MapFix (${split.own.length})`;
                if (split.google.length) return `Відгуки Google Maps (${imported || split.google.length})`;
                if (showsGoogleRating(loc, split.own)) return 'Оцінка в Google';
                if (imported > 0) return `Відгуки (${imported})`;
                return 'Відгуки';
            }

            function defaultOrderServiceName(loc) {
                if (State.service?.name) return State.service.name;
                const keys = Object.keys(loc?.prices || {});
                return keys[0] || '';
            }

            function getChatHref(loc) {
                const tg = getTelegramUsername(loc);
                if (tg) return 'https://t.me/' + encodeURIComponent(tg);
                const phone = String(loc?.phone || '').replace(/\D/g, '');
                if (phone) return 'https://t.me/+' + phone;
                return '';
            }

            function findServicePrice(loc, serviceName) {
                const prices = loc?.prices || {};
                if (!serviceName) return '';
                if (Object.prototype.hasOwnProperty.call(prices, serviceName) && prices[serviceName]) {
                    return prices[serviceName];
                }
                const want = String(serviceName).trim().toLowerCase();
                const key = Object.keys(prices).find((k) => String(k).trim().toLowerCase() === want);
                return key ? prices[key] : '';
            }

            function openGoogleImport() {
                closeUserMenu();
                googleImportModal.classList.remove('hidden');
                googleImportMessage.textContent = '';
                document.getElementById('googleImportUrl').focus();
            }

            function closeGoogleImport() {
                googleImportModal.classList.add('hidden');
            }

            function renderGoogleImportPreview(data) {
                googleImportData = data;
                const place = data.place || {};
                const categories = (data.catalogOptions || []).map((category) =>
                    `<option value="${escapeHtml(category.key)}" ${category.key === data.category ? 'selected' : ''}>${escapeHtml(category.name || category.key)}</option>`
                ).join('');
                const selectedCategory = (data.catalogOptions || []).find((category) => category.key === data.category);
                const selectedSubs = new Set(
                    Array.isArray(data.subcategories) && data.subcategories.length
                        ? data.subcategories
                        : data.subcategory
                          ? [data.subcategory]
                          : []
                );
                const subCheckboxes = (selectedCategory?.subcats || []).map((subcategory) =>
                    `<label><input type="checkbox" class="google-import-sub" value="${escapeHtml(subcategory.key)}" ${selectedSubs.has(subcategory.key) ? 'checked' : ''}> ${escapeHtml(subcategory.name || subcategory.key)}</label>`
                ).join('');
                const schedule = Object.entries(place.schedule || {})
                    .map(([day, hours]) => `${escapeHtml(day)}: ${escapeHtml(hours)}`)
                    .join('<br>');
                const partialNotice = data.isPartial
                    ? '<p style="color:#b45309;margin:8px 0 0">Без API імпортовано базові дані: назву та координати. Інші поля можна додати пізніше.</p>'
                    : '';

                googleImportPreview.classList.remove('hidden');
                googleImportPreview.innerHTML = `
                    <strong style="font-size:15px">${escapeHtml(place.title || 'Місце')}</strong><br>
                    ${place.address ? `${escapeHtml(place.address)}<br>` : ''}
                    ${place.phone ? `${escapeHtml(place.phone)}<br>` : ''}
                    Координати: ${Number(place.lat).toFixed(5)}, ${Number(place.lng).toFixed(5)}
                    ${place.rating ? `<br>★ ${Number(place.rating).toFixed(1)} · оцінка в Google (${Number(place.reviewsCount) || 0})` : ''}
                    ${schedule ? `<p><strong>Графік роботи</strong><br>${schedule}</p>` : ''}
                    ${partialNotice}
                    <label for="googleImportCategory">Категорія</label>
                    <select id="googleImportCategory">${categories}</select>
                    <label>Підкатегорії (можна кілька)</label>
                    <div id="googleImportSubcats" class="import-subcats-box">${subCheckboxes || '<span style="color:var(--muted)">Немає підкатегорій</span>'}</div>
                    <div class="import-modal-actions">
                        <button type="button" class="import-modal-primary" id="googleImportSaveBtn">Додати на карту</button>
                    </div>`;

                const categorySelect = document.getElementById('googleImportCategory');
                categorySelect.onchange = () => {
                    const category = (data.catalogOptions || []).find((item) => item.key === categorySelect.value);
                    const box = document.getElementById('googleImportSubcats');
                    box.innerHTML = (category?.subcats || []).map((subcategory) =>
                        `<label><input type="checkbox" class="google-import-sub" value="${escapeHtml(subcategory.key)}"> ${escapeHtml(subcategory.name || subcategory.key)}</label>`
                    ).join('') || '<span style="color:var(--muted)">Немає підкатегорій</span>';
                };
                document.getElementById('googleImportSaveBtn').onclick = () => runGoogleImport(false);
            }

            function getGoogleImportSelectedSubcats() {
                return [...document.querySelectorAll('.google-import-sub:checked')].map((el) => el.value);
            }

            async function runGoogleImport(dryRun) {
                const url = document.getElementById('googleImportUrl').value.trim();
                if (!url) {
                    googleImportMessage.className = 'import-message error';
                    googleImportMessage.textContent = 'Вставте посилання Google Maps';
                    return;
                }
                googleImportMessage.className = 'import-message';
                googleImportMessage.textContent = dryRun ? 'Розпізнаємо місце…' : 'Додаємо на карту…';
                const body = { url, dryRun };
                if (!dryRun) {
                    body.category = document.getElementById('googleImportCategory')?.value || googleImportData?.category;
                    const subs = getGoogleImportSelectedSubcats();
                    body.subcategories = subs;
                    body.subcategory = subs[0] || '';
                }
                try {
                    const response = await fetch('/api/import-google-maps-url', {
                        method: 'POST',
                        credentials: 'same-origin',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify(body)
                    });
                    const data = await response.json().catch(() => ({}));
                    if (!response.ok) throw new Error(data.error || 'Не вдалося імпортувати місце');
                    if (dryRun) {
                        renderGoogleImportPreview(data);
                        googleImportMessage.className = 'import-message success';
                        googleImportMessage.textContent = `Знайдено. AI категорія: ${data.categoryName || data.category}`;
                    } else {
                        googleImportMessage.className = 'import-message success';
                        googleImportMessage.textContent = 'Місце додано на карту';
                        await refreshMapData();
                        setTimeout(closeGoogleImport, 900);
                    }
                } catch (error) {
                    googleImportMessage.className = 'import-message error';
                    googleImportMessage.textContent = error.message;
                }
            }

            document.getElementById('googleImportPreviewBtn').onclick = () => runGoogleImport(true);
            document.getElementById('googleImportClose').onclick = closeGoogleImport;
            googleImportModal.addEventListener('click', (event) => {
                if (event.target === googleImportModal) closeGoogleImport();
            });

            function closeUserMenu() {
                userMenu.classList.remove('show');
                profileBtn.setAttribute('aria-expanded', 'false');
                document.querySelector('.top-header')?.classList.remove('user-menu-open');
            }

            function openUserMenu() {
                userMenu.classList.add('show');
                profileBtn.setAttribute('aria-expanded', 'true');
                document.querySelector('.top-header')?.classList.add('user-menu-open');
            }

            function pwaInstallMenuItemHtml() {
                if (window.MapfixPwa?.isStandalone?.()) return '';
                return `<button type="button" class="user-menu-item" id="installAppMenuBtn">📲 Встановити додаток</button>`;
            }

            function bindInstallAppMenuBtn() {
                const btn = document.getElementById('installAppMenuBtn');
                if (!btn) return;
                btn.onclick = () => {
                    closeUserMenu();
                    window.MapfixPwa?.promptInstall?.();
                };
            }

            function updateHeaderAuthUI() {
                const u = State.currentUser;
                const loginBtn = document.getElementById('loginHeaderBtn');
                profileBtn.classList.toggle('logged-in', !!u);
                profileBtn.classList.remove('hidden');
                if (loginBtn) {
                    loginBtn.classList.toggle('hidden', !!u);
                    loginBtn.href = withTrackingQuery('/login.html');
                }
                profileBtn.title = u ? u.login : 'Меню';
                profileBtn.textContent = u ? '👤' : '☰';

                if (!u) {
                    userMenu.innerHTML = `
                        <div class="user-menu-header">Гість</div>
                        <a class="user-menu-item" href="${escapeHtml(withTrackingQuery('/login.html'))}">Увійти</a>
                        <a class="user-menu-item" href="${escapeHtml(withTrackingQuery('/register.html'))}">Реєстрація</a>
                        <a class="user-menu-item" href="${escapeHtml(withTrackingQuery('/register.html?role=provider'))}">Реєстрація майстра</a>
                        <button type="button" class="user-menu-item" id="siteBugMenuBtn">🐞 Повідомити про помилку</button>
                        ${pwaInstallMenuItemHtml()}`;
                    bindInstallAppMenuBtn();
                    bindSiteBugMenuBtn();
                    return;
                }

                let cabinetLabel = 'Мій кабінет';
                let cabinetHref = '/client';
                if (u.role === 'provider') {
                    cabinetLabel = 'Кабінет бізнесу';
                    cabinetHref = '/admin';
                } else if (u.role === 'admin') {
                    cabinetLabel = 'Адмін-панель';
                    cabinetHref = '/admin';
                }

                userMenu.innerHTML = `
                    <div class="user-menu-header">
                        Ви в системі
                        <strong>${u.login}</strong>
                    </div>
                    <a class="user-menu-item" href="${cabinetHref}">${cabinetLabel}</a>
                    <button type="button" class="user-menu-item" id="importGoogleMenuBtn">Додати з Google Maps</button>
                    <button type="button" class="user-menu-item" id="siteBugMenuBtn">🐞 Повідомити про помилку</button>
                    ${pwaInstallMenuItemHtml()}
                    <button type="button" class="user-menu-item danger" id="logoutMenuBtn">Вийти</button>`;

                document.getElementById('importGoogleMenuBtn').onclick = openGoogleImport;
                bindInstallAppMenuBtn();
                bindSiteBugMenuBtn();
                document.getElementById('logoutMenuBtn').onclick = async () => {
                    await fetch('/api/logout', { method: 'POST' }).catch(() => {});
                    State.currentUser = null;
                    State.favoriteIds = new Set(readGuestFavs());
                    closeUserMenu();
                    updateHeaderAuthUI();
                    if (State.selectedLocation) paintFavoriteState(State.selectedLocation.id);
                };
            }

            updateHeaderAuthUI();

            profileBtn.addEventListener('click', (e) => {
                e.stopPropagation();
                if (userMenu.classList.contains('show')) closeUserMenu();
                else openUserMenu();
            });

            document.addEventListener('click', (e) => {
                if (!e.target.closest('.profile-wrap')) closeUserMenu();
            });

            document.getElementById('addBusinessBtn').addEventListener('click', () => {
                window.startAddBusinessFlow();
            });

            window.startAddBusinessFlow = function() {
                const u = State.currentUser;
                if (!u) {
                    window.location.href = withTrackingQuery('/register.html?role=provider&next=' + encodeURIComponent('/admin?newLocation=1'));
                    return;
                }
                if (u.role === 'client') {
                    window.location.href = withTrackingQuery('/register.html?role=provider&next=' + encodeURIComponent('/admin?newLocation=1'));
                    return;
                }
                openGoogleImport();
            };

            document.getElementById('brandHomeBtn')?.addEventListener('click', () => {
                resetToHome();
            });

            function parseClientLanding() {
                const boot = window.__MAPFIX_LANDING;
                if (boot && (boot.cat || boot.area || boot.loc || boot.sub)) return boot;
                const parts = window.location.pathname.split('/').filter(Boolean).map((p) => {
                    try { return decodeURIComponent(p); } catch { return p; }
                });
                const q = new URLSearchParams(window.location.search);
                const cats = window.masterCatalog || {};
                const aliases = {
                    santekhnik: { cat: 'home', sub: 'plumber' },
                    santehnik: { cat: 'home', sub: 'plumber' },
                    elektrik: { cat: 'home', sub: 'electrician' },
                    elektryk: { cat: 'home', sub: 'electrician' },
                    'majster-dodomu': { cat: 'home', sub: 'handyman' },
                    shynomontazh: { cat: 'auto', sub: 'tyres' },
                    sto: { cat: 'auto' },
                    avtoservis: { cat: 'auto' },
                    manikiur: { cat: 'beauty' },
                    barbershop: { cat: 'beauty' },
                    'salon-krasy': { cat: 'beauty' },
                    'remont-tehniky': { cat: 'repair' },
                };
                let loc = q.get('loc');
                let cat = q.get('cat');
                let area = resolveMapArea(q.get('area'))?.key || null;
                let sub = q.get('sub');
                if (parts[0] === 'p' && parts[1]) loc = parts[1];
                if (parts[0] === 'kyiv' || parts[0] === 'kiev') {
                    const a = (parts[1] || '').toLowerCase();
                    const b = (parts[2] || '').toLowerCase();
                    const c = (parts[3] || '').toLowerCase();
                    const areaA = resolveMapArea(a);
                    const aliasA = aliases[a];
                    const aliasB = aliases[b];
                    if (areaA) {
                        area = areaA.key;
                        if (b && cats[b]) {
                            cat = b;
                            if (c) sub = c;
                        } else if (aliasB) {
                            cat = aliasB.cat;
                            sub = aliasB.sub || sub;
                        }
                    } else if (aliasA) {
                        cat = aliasA.cat;
                        sub = aliasA.sub || sub;
                    } else if (a && cats[a]) {
                        cat = a;
                        if (b) sub = b;
                    }
                }
                return { loc, cat, area, sub };
            }

            function sharePathFromState() {
                if (State.selectedLocation) return '/p/' + encodeURIComponent(State.selectedLocation.id);
                if (State.area && State.category && State.subcategory) {
                    return '/kyiv/' + encodeURIComponent(State.area) + '/' + encodeURIComponent(State.category) + '/' + encodeURIComponent(State.subcategory);
                }
                if (State.area && State.category) return '/kyiv/' + encodeURIComponent(State.area) + '/' + encodeURIComponent(State.category);
                if (State.area) return '/kyiv/' + encodeURIComponent(State.area);
                if (State.category && State.subcategory) {
                    return '/kyiv/' + encodeURIComponent(State.category) + '/' + encodeURIComponent(State.subcategory);
                }
                if (State.category) return '/kyiv/' + encodeURIComponent(State.category);
                return '/';
            }

            function categoryHref(catKey) {
                return State.area
                    ? '/kyiv/' + encodeURIComponent(State.area) + '/' + encodeURIComponent(catKey)
                    : '/kyiv/' + encodeURIComponent(catKey);
            }

            const urlParams = new URLSearchParams(window.location.search);
            const landing = parseClientLanding();
            const urlLoc = landing.loc || urlParams.get('loc');
            const urlCat = landing.cat || urlParams.get('cat');
            const urlSub = landing.sub || urlParams.get('sub');
            if (landing.area) {
                const area = resolveMapArea(landing.area);
                if (area) applyMapArea(area);
            }
            if (!urlLoc && urlCat && window.masterCatalog?.[urlCat]) {
                State.category = urlCat;
                if (urlSub && window.masterCatalog[urlCat]?.subcats?.[urlSub]) {
                    State.subcategory = urlSub;
                }
            }
            const qSearch = (urlParams.get('q') || '').trim();
            if (qSearch) State.locationSearchQuery = qSearch;
            if (urlLoc) {
                setTimeout(() => openMasterDetail(urlLoc, { mode: 'dive', forceMode: true, keepServerSeo: true }), 400);
            }
            if (urlParams.get('add') === '1') {
                setTimeout(() => {
                    const u = State.currentUser;
                    if (u && (u.role === 'provider' || u.role === 'admin')) openGoogleImport();
                }, 500);
            }
            if (urlParams.get('claim') === '1' && urlLoc) {
                setTimeout(() => {
                    if (State.currentUser && State.currentUser.role !== 'admin') {
                        window.startCardClaim(urlLoc, null, { fromQuery: true });
                    } else {
                        document.getElementById('claimPhoneInput')?.focus();
                    }
                }, 700);
            }
            if (urlParams.get('feedback') === '1') {
                setTimeout(() => openSiteFeedbackModal(), 450);
            }

            window.placeOrder = async function(locationId, serviceName) {
                const backToLoc = '/p/' + encodeURIComponent(locationId);
                if (!State.currentUser) {
                    if (confirm('Увійдіть як клієнт, щоб замовити послугу. Перейти до входу?')) {
                        window.location.href = withTrackingQuery('/login.html?next=' + encodeURIComponent(backToLoc));
                    }
                    return;
                }
                if (State.currentUser.role !== 'client') {
                    alert('Замовлення доступне лише для ролі клієнта');
                    return;
                }
                const preferredAt = prompt('Бажана дата/час (або залиште порожнім):', '') || '';
                const note = prompt('Коментар для майстра (необовʼязково):', '') || '';
                const callBack = confirm('OK — щоб майстер передзвонив.\nСкасувати — без уподобань щодо дзвінка.')
                    ? 'call'
                    : 'any';
                try {
                    const res = await fetch('/api/orders', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        credentials: 'same-origin',
                        body: JSON.stringify({
                            locationId,
                            serviceName,
                            preferredAt: preferredAt.trim() || undefined,
                            note: note.trim() || undefined,
                            contactMode: callBack,
                        }),
                    });
                    const data = await res.json();
                    if (!res.ok) throw new Error(data.error);
                    trackLocationClick(locationId, 'order');
                    alert('Замовлення створено! Майстра сповіщено. Дивіться статус у кабінеті клієнта.');
                } catch (err) {
                    alert(err.message);
                }
            };

            window.shareLocation = async function(locationId) {
                const loc = window.mockLocations.find((l) => l.id === locationId);
                const url = `${location.origin}/p/${encodeURIComponent(locationId)}?utm_source=share&utm_medium=button&utm_campaign=card`;
                const title = loc?.title || 'Mapfix';
                const text = loc ? `${loc.title} — ${loc.address || 'на Mapfix'}` : 'Mapfix';
                trackLocationClick(locationId, 'share');
                try {
                    if (navigator.share) {
                        await navigator.share({ title, text, url });
                        return;
                    }
                } catch (_) {}
                try {
                    await navigator.clipboard.writeText(url);
                    alert('Посилання скопійовано');
                } catch (_) {
                    prompt('Скопіюйте посилання:', url);
                }
            };

            window.showLocationQr = function(locationId) {
                trackLocationClick(locationId, 'share');
                const loc = window.mockLocations.find((l) => l.id === locationId);
                const src = `/api/qr/${encodeURIComponent(locationId)}.svg`;
                const old = document.getElementById('mf-qr-modal');
                if (old) old.remove();
                const wrap = document.createElement('div');
                wrap.id = 'mf-qr-modal';
                wrap.setAttribute('role', 'dialog');
                wrap.setAttribute('aria-label', 'QR-код картки');
                wrap.style.cssText = 'position:fixed;inset:0;z-index:99999;background:rgba(0,0,0,.55);display:flex;align-items:center;justify-content:center;padding:16px';
                wrap.innerHTML = `<div style="background:#fff;border-radius:16px;padding:20px;max-width:340px;width:100%;text-align:center;color:#111">
                    <div style="font-weight:700;margin-bottom:6px">${escapeHtml(loc?.title || 'Mapfix')}</div>
                    <div style="font-size:13px;color:#555;margin-bottom:12px">Покажіть клієнту або роздрукуйте — QR відкриває цю картку на Mapfix</div>
                    <img src="${src}" alt="QR-код" style="width:240px;height:240px">
                    <div style="display:flex;gap:8px;justify-content:center;margin-top:14px">
                        <a href="${src}" download="mapfix-qr-${escapeHtml(locationId)}.svg" class="profile-quick-btn">Завантажити</a>
                        <button type="button" class="profile-quick-btn" data-close>Закрити</button>
                    </div></div>`;
                wrap.addEventListener('click', (e) => { if (e.target === wrap || e.target.hasAttribute('data-close')) wrap.remove(); });
                document.body.appendChild(wrap);
            };

            window.reportLocation = async function(locationId) {
                const backToLoc = '/p/' + encodeURIComponent(locationId);
                if (!State.currentUser) {
                    if (confirm('Увійдіть, щоб надіслати скаргу. Перейти до входу?')) {
                        location.href = withTrackingQuery('/login.html?next=' + encodeURIComponent(backToLoc));
                    }
                    return;
                }
                const message = prompt('Опишіть проблему з цим закладом:');
                if (!message || message.trim().length < 5) return;
                try {
                    const res = await fetch('/api/reports', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        credentials: 'same-origin',
                        body: JSON.stringify(Object.assign({
                            locationId,
                            reason: 'location',
                            message: message.trim(),
                        }, analyticsBody())),
                    });
                    const data = await res.json();
                    if (!res.ok) throw new Error(data.error);
                    alert('Скаргу надіслано. Дякуємо!');
                } catch (err) {
                    alert(err.message);
                }
            };

            const STALE_PHONE_KEY = 'mf_stale_phone';
            const stalePhonePending = new Set();

            function readStalePhoneIds() {
                try {
                    const raw = sessionStorage.getItem(STALE_PHONE_KEY);
                    const ids = raw ? JSON.parse(raw) : [];
                    return Array.isArray(ids) ? ids.map((id) => String(id)) : [];
                } catch (_) {
                    return [];
                }
            }

            function stalePhoneReported(locationId) {
                return readStalePhoneIds().includes(String(locationId));
            }

            function markStalePhoneReported(locationId) {
                try {
                    const ids = readStalePhoneIds();
                    const id = String(locationId);
                    if (!ids.includes(id)) ids.push(id);
                    sessionStorage.setItem(STALE_PHONE_KEY, JSON.stringify(ids.slice(-40)));
                } catch (_) {}
            }

            function showStalePhoneDone(btn) {
                if (!btn) return;
                btn.disabled = true;
                btn.textContent = 'Дякуємо, ми перевіримо номер';
            }

            window.reportStalePhone = async function(locationId) {
                const btn = document.getElementById('stalePhoneBtn');
                const note = document.getElementById('stalePhoneNote');
                if (note) {
                    note.hidden = true;
                    note.textContent = '';
                }
                if (stalePhoneReported(locationId)) {
                    showStalePhoneDone(btn);
                    return;
                }
                if (stalePhonePending.has(locationId)) return;
                stalePhonePending.add(locationId);
                if (btn) btn.disabled = true;
                try {
                    const res = await fetch('/api/reports', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        credentials: 'same-origin',
                        body: JSON.stringify(Object.assign({
                            locationId,
                            reason: 'stale_phone',
                            page: location.pathname + location.search,
                        }, analyticsBody())),
                    });
                    const data = await res.json().catch(() => ({}));
                    if (!res.ok) throw new Error(data.error || 'Не вдалося надіслати');
                    markStalePhoneReported(locationId);
                    showStalePhoneDone(btn);
                } catch (err) {
                    stalePhonePending.delete(locationId);
                    if (btn) btn.disabled = false;
                    if (note) {
                        note.hidden = false;
                        note.textContent = err.message || 'Не вдалося надіслати';
                    }
                }
            };

            function openSiteFeedbackModal() {
                const modal = document.getElementById('siteFeedbackModal');
                const msgEl = document.getElementById('siteFeedbackMsg');
                const textEl = document.getElementById('siteFeedbackMessage');
                if (!modal) return;
                if (msgEl) {
                    msgEl.className = 'site-feedback-msg';
                    msgEl.textContent = '';
                }
                if (textEl && !textEl.value) textEl.focus();
                modal.classList.add('show');
                modal.setAttribute('aria-hidden', 'false');
                closeUserMenu();
            }

            function closeSiteFeedbackModal() {
                const modal = document.getElementById('siteFeedbackModal');
                if (!modal) return;
                modal.classList.remove('show');
                modal.setAttribute('aria-hidden', 'true');
            }

            function bindSiteBugMenuBtn() {
                document.getElementById('siteBugMenuBtn')?.addEventListener('click', () => openSiteFeedbackModal());
            }

            document.getElementById('siteFeedbackCancel')?.addEventListener('click', () => closeSiteFeedbackModal());
            document.getElementById('siteFeedbackModal')?.addEventListener('click', (e) => {
                if (e.target === e.currentTarget) closeSiteFeedbackModal();
            });
            document.getElementById('siteFeedbackSend')?.addEventListener('click', async () => {
                const textEl = document.getElementById('siteFeedbackMessage');
                const contactEl = document.getElementById('siteFeedbackContact');
                const msgEl = document.getElementById('siteFeedbackMsg');
                const sendBtn = document.getElementById('siteFeedbackSend');
                const message = (textEl?.value || '').trim();
                if (message.length < 5) {
                    if (msgEl) {
                        msgEl.className = 'site-feedback-msg err';
                        msgEl.textContent = 'Опишіть проблему детальніше (мін. 5 символів)';
                    }
                    return;
                }
                if (sendBtn) sendBtn.disabled = true;
                try {
                    const res = await fetch('/api/feedback', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        credentials: 'same-origin',
                        body: JSON.stringify({
                            message,
                            contact: (contactEl?.value || '').trim(),
                            page: location.pathname + location.search,
                        }),
                    });
                    const data = await res.json().catch(() => ({}));
                    if (!res.ok) throw new Error(data.error || 'Не вдалося надіслати');
                    if (textEl) textEl.value = '';
                    if (contactEl) contactEl.value = '';
                    if (msgEl) {
                        msgEl.className = 'site-feedback-msg ok';
                        msgEl.textContent = 'Дякуємо! Повідомлення надіслано.';
                    }
                    setTimeout(() => closeSiteFeedbackModal(), 1200);
                } catch (err) {
                    if (msgEl) {
                        msgEl.className = 'site-feedback-msg err';
                        msgEl.textContent = err.message || 'Помилка надсилання';
                    }
                } finally {
                    if (sendBtn) sendBtn.disabled = false;
                }
            });

            window.toggleFavorite = async function(locationId) {
                const id = String(locationId || '').trim();
                if (!id) return;
                const user = State.currentUser;
                if (user && user.role !== 'client') {
                    if (confirm('Увійдіть як клієнт. Перейти до реєстрації?')) {
                        window.location.href = withTrackingQuery('/register.html');
                    }
                    return;
                }
                const isFav = State.favoriteIds.has(id);
                if (!user) {
                    const ids = readGuestFavs();
                    writeGuestFavs(isFav ? ids.filter((item) => item !== id) : ids.concat(id));
                    if (isFav) State.favoriteIds.delete(id);
                    else {
                        State.favoriteIds.add(id);
                        trackLocationClick(id, 'favorite');
                    }
                    paintFavoriteState(id);
                    return;
                }
                const url = isFav
                    ? `/api/client/favorites/${encodeURIComponent(id)}`
                    : '/api/client/favorites';
                const res = await fetch(url, {
                    method: isFav ? 'DELETE' : 'POST',
                    credentials: 'same-origin',
                    headers: { 'Content-Type': 'application/json' },
                    body: isFav ? undefined : JSON.stringify({ locationId: id }),
                });
                const data = await res.json().catch(() => ({}));
                if (!res.ok) return alert(data.error || 'Помилка');
                if (isFav) {
                    State.favoriteIds.delete(id);
                    writeGuestFavs(readGuestFavs().filter((item) => item !== id));
                } else {
                    State.favoriteIds.add(id);
                    trackLocationClick(id, 'favorite');
                }
                paintFavoriteState(id);
            };

            const appShell = document.getElementById('app-shell');
            const categoryStrip = document.getElementById('categoryStrip');
            const catalogNav = document.getElementById('catalogNav');
            const sidebarContent = document.getElementById('sidebarContent');
            const navBackBtn = document.getElementById('navBackBtn');
            const navTitle = document.getElementById('navTitle');
            const sortPanelWrap = document.getElementById('sortPanelWrap');
            const sidebarListView = document.getElementById('sidebar-list-view');

            // Visible SEO text from the server (#seoAbout). It belongs to one landing URL: keep it at the end of
            // whichever list is on screen, and hide it as soon as the address is another page or a card is open.
            (function initSeoAbout() {
                const about = document.getElementById('seoAbout');
                if (!about) return;
                const hosts = [sidebarContent, catalogNav].filter(Boolean);
                const samePath = (a, b) => {
                    const clean = (v) => {
                        let out = String(v || '');
                        try { out = decodeURIComponent(out); } catch (_) { /* keep raw */ }
                        return out.replace(/\/+$/, '') || '/';
                    };
                    return clean(a) === clean(b);
                };
                let queued = false;
                function sync() {
                    queued = false;
                    const onLanding = samePath(window.location.pathname, about.dataset.path);
                    about.hidden = !onLanding;
                    if (!onLanding) return;
                    const host = hosts.find((h) => window.getComputedStyle(h).display !== 'none');
                    if (host && (about.parentNode !== host || host.lastElementChild !== about)) host.appendChild(about);
                }
                function queueSync() {
                    if (queued) return;
                    queued = true;
                    Promise.resolve().then(sync);
                }
                const observer = new MutationObserver(queueSync);
                hosts.forEach((h) => observer.observe(h, { childList: true, attributes: true, attributeFilter: ['style'] }));
                const titleEl = document.head.querySelector('title');
                if (titleEl) observer.observe(titleEl, { childList: true, characterData: true, subtree: true });
                window.addEventListener('popstate', queueSync);
                queueSync();
            })();

            const CATEGORY_ICONS = {
                beauty: 'fa-scissors',
                auto: 'fa-car',
                repair: 'fa-wrench',
                pets: 'fa-paw',
                home: 'fa-house',
                education: 'fa-graduation-cap',
                sport: 'fa-dumbbell',
                rental: 'fa-key',
                medical: 'fa-heart-pulse',
                food: 'fa-utensils',
                furniture: 'fa-couch',
                legal: 'fa-scale-balanced',
                it: 'fa-laptop',
                events: 'fa-camera',
                moving: 'fa-truck',
            };
            if (window.__mapfixTaxonomy && window.__mapfixTaxonomy.icons) {
                Object.assign(CATEGORY_ICONS, window.__mapfixTaxonomy.icons);
            }

            function categoryIconClass(catKey) {
                return CATEGORY_ICONS[catKey] || 'fa-map-location-dot';
            }

            function disclaimerText(catKey) {
                const map = window.__mapfixTaxonomy && window.__mapfixTaxonomy.disclaimers;
                return (map && map[catKey]) || '';
            }

            function serviceDisclaimerHtml(catKey) {
                const text = disclaimerText(catKey);
                if (!text) return '';
                return `<p class="service-disclaimer">${escapeHtml(text)}</p>`;
            }

            function pinDomainClass(catKey) {
                const domain = window.__mapfixTaxonomy && window.__mapfixTaxonomy.pins
                    ? window.__mapfixTaxonomy.pins[catKey]
                    : '';
                return domain ? ' pin-' + domain : '';
            }

            function categoryLabel(name) {
                return String(name || '').replace(/^[^\p{L}\p{N}]+/u, '').trim() || name;
            }

            function isMobileLayout() {
                return window.matchMedia('(max-width: 768px)').matches;
            }

            function syncMobileViewport() {
                const shell = document.getElementById('app-shell');
                const root = document.documentElement;
                const mobile = isMobileLayout();
                const ua = navigator.userAgent || '';
                const android = /Android/i.test(ua);
                const standalone =
                    window.matchMedia('(display-mode: standalone)').matches ||
                    Boolean(window.navigator.standalone);
                const vv = window.visualViewport;
                let covered = 0;
                if (vv) {
                    covered = Math.max(0, Math.round(window.innerHeight - (vv.height + vv.offsetTop)));
                }
                let chromePad = covered;
                if (mobile && android && !standalone && chromePad < 40) chromePad = 48;
                if (!mobile) chromePad = 0;
                root.style.setProperty('--chrome-nav-pad', chromePad + 'px');

                if (!shell) return;
                if (!mobile || !vv) {
                    shell.style.position = '';
                    shell.style.top = '';
                    shell.style.left = '';
                    shell.style.right = '';
                    shell.style.height = '';
                    return;
                }
                shell.style.position = 'fixed';
                shell.style.left = '0';
                shell.style.right = '0';
                shell.style.top = Math.max(0, Math.round(vv.offsetTop)) + 'px';
                shell.style.height = Math.round(vv.height) + 'px';
            }

            syncMobileViewport();
            window.addEventListener('resize', syncMobileViewport);
            window.visualViewport?.addEventListener('resize', () => {
                syncMobileViewport();
                if (typeof map !== 'undefined' && map && map.invalidateSize) {
                    map.invalidateSize();
                }
                if (typeof window.__mapfixRelayoutSheet === 'function') window.__mapfixRelayoutSheet();
                if (typeof positionPinLink === 'function' && State.selectedLocation) positionPinLink();
                if (typeof syncSearchSuggestViewport === 'function') syncSearchSuggestViewport();
            });
            window.visualViewport?.addEventListener('scroll', () => {
                syncMobileViewport();
                if (typeof syncSearchSuggestViewport === 'function') syncSearchSuggestViewport();
            });

            function expandBottomSheet() {
                if (isMobileLayout()) {
                    appShell.classList.add('sheet-expanded');
                    appShell.classList.remove('sheet-dive', 'sheet-browse');
                }
                setTimeout(() => map.invalidateSize(), 400);
            }

            function browseBottomSheet() {
                if (isMobileLayout()) {
                    appShell.classList.add('sheet-expanded', 'sheet-browse');
                    appShell.classList.remove('sheet-dive');
                }
                setTimeout(() => map.invalidateSize(), 400);
            }

            function collapseBottomSheet() {
                if (isMobileLayout()) {
                    appShell.classList.remove('sheet-expanded', 'sheet-dive', 'sheet-browse');
                }
                setTimeout(() => map.invalidateSize(), 400);
            }

            function getSheetLevel() {
                if (appShell.classList.contains('sheet-dive') || appShell.classList.contains('sheet-browse')) {
                    return 2;
                }
                if (appShell.classList.contains('sheet-expanded')) return 1;
                return 0;
            }

            function raiseSheetLevel() {
                const level = getSheetLevel();
                if (level <= 0) expandBottomSheet();
                else browseBottomSheet();
            }

            function lowerOpenCard() {
                if (!State.selectedLocation) return false;
                if (State.detailMode !== 'preview' && State.detailMode !== 'dive') return false;
                closeMasterDetail({ fromSwipe: true });
                return true;
            }

            function lowerSheetLevel() {
                if (State.selectedLocation && (State.detailMode === 'preview' || State.detailMode === 'dive')) {
                    lowerOpenCard();
                    return;
                }
                const level = getSheetLevel();
                if (level >= 2) {
                    expandBottomSheet();
                } else if (level === 1) {
                    collapseBottomSheet();
                }
            }

            let sheetHistoryLock = false;
            let skipSheetReveal = false;

            function revealMobileSheet(snap) {
                if (skipSheetReveal) return;
                if (typeof window.__mapfixSetSheetSnap === 'function') {
                    window.__mapfixSetSheetSnap(snap, { nav: true, animate: true });
                }
            }

            function sheetHistorySnapshot(depth) {
                return {
                    mfSheet: 1,
                    mfDepth: depth,
                    area: State.area || null,
                    category: State.category || null,
                    subcategory: State.subcategory || null,
                    service: State.service ? { name: State.service.name, price: State.service.price } : null,
                    loc: State.selectedLocation ? State.selectedLocation.id : null,
                    q: State.locationSearchQuery || '',
                    detailMode: State.detailMode || null,
                    sheetSnap: (typeof window.__mapfixGetSheetSnap === 'function' && window.__mapfixGetSheetSnap()) || 'peek',
                };
            }

            function sameSheetSnapshot(a, b) {
                if (!a || !b) return false;
                return a.area === b.area
                    && a.category === b.category
                    && a.subcategory === b.subcategory
                    && (a.service && a.service.name) === (b.service && b.service.name)
                    && (a.loc || null) === (b.loc || null)
                    && (a.q || '') === (b.q || '');
            }

            function commitSheetNavigation() {
                if (sheetHistoryLock || skipSheetReveal || !isMobileLayout()) return;
                const depth = (history.state && history.state.mfDepth) || 0;
                const snap = sheetHistorySnapshot(depth + 1);
                if (history.state && history.state.mfSheet && sameSheetSnapshot(history.state, snap)) return;
                history.pushState(snap, '', sharePathFromState());
            }

            function replaceSheetHistory() {
                if (!isMobileLayout()) return;
                const depth = (history.state && history.state.mfDepth) || 0;
                history.replaceState(sheetHistorySnapshot(depth), '', sharePathFromState());
            }

            function ensureSheetHistory() {
                if (!isMobileLayout()) return;
                if (history.state && history.state.mfSheet) return;
                history.replaceState(sheetHistorySnapshot(0), '', window.location.pathname + window.location.search);
            }

            function initMobileSheet() {
                const sidebar = document.getElementById('sidebar');
                if (!sidebar || window.__mapfixSheetReady) return;
                window.__mapfixSheetReady = true;
                let snap = 'peek';
                let userAdjusted = false;
                let dragging = false;
                let pointerId = null;
                let mode = null;
                let startY = 0;
                let startX = 0;
                let startTranslate = 0;
                let gestureOrigin = 0;
                let translate = 0;
                let scroller = null;
                let raf = 0;
                const samples = [];
                const shell = appShell;

                function viewH() {
                    return shell.clientHeight || window.innerHeight;
                }
                function snapY(name) {
                    const h = viewH();
                    const visible = name === 'full' ? 0.92 : name === 'half' ? 0.55 : 0.30;
                    return Math.max(0, Math.round(h * 0.92 - h * visible));
                }
                function paint(y, animate) {
                    translate = y;
                    sidebar.style.transition = animate ? 'transform 0.3s cubic-bezier(0.32, 0.72, 0, 1)' : 'none';
                    sidebar.style.transform = 'translate3d(0,' + Math.round(y) + 'px,0)';
                    const visible = Math.max(0, Math.round(viewH() * 0.92 - y));
                    shell.style.setProperty('--sheet-visible', visible + 'px');
                    shell.classList.remove('sheet-snap-peek', 'sheet-snap-half', 'sheet-snap-full');
                    shell.classList.add('sheet-snap-' + snap);
                    // Нитки мають їхати за видимим краєм шторки, а не лишатися біля пошуку.
                    if (State.selectedLocation && typeof positionPinLink === 'function') {
                        positionPinLink();
                        if (animate) {
                            const started = performance.now();
                            const follow = (now) => {
                                if (!State.selectedLocation) return;
                                positionPinLink();
                                if (now - started < 380) requestAnimationFrame(follow);
                            };
                            requestAnimationFrame(follow);
                        }
                    }
                }
                function finishSnap(name, animate) {
                    if (!isMobileLayout()) {
                        sidebar.style.transform = '';
                        sidebar.style.transition = '';
                        shell.style.removeProperty('--sheet-visible');
                        return;
                    }
                    snap = name;
                    const y = snapY(name);
                    const motion = animate && !reducedMotion();
                    paint(y, motion);
                    if (State.selectedLocation) {
                        const settle = () => {
                            if (!State.selectedLocation || typeof panSelectedIntoView !== 'function') return;
                            panSelectedIntoView(State.selectedLocation);
                        };
                        if (motion) setTimeout(settle, 380);
                        else settle();
                    }
                    let fired = false;
                    const done = () => {
                        if (fired) return;
                        fired = true;
                        sidebar.removeEventListener('transitionend', done);
                        if (map && map.invalidateSize) map.invalidateSize({ animate: false });
                    };
                    if (motion) {
                        sidebar.addEventListener('transitionend', done);
                        setTimeout(done, 360);
                    } else done();
                }
                window.__mapfixGetSheetSnap = () => snap;
                window.__mapfixSetSheetSnap = (name, opts = {}) => {
                    if (!isMobileLayout()) return;
                    if (opts.fromUser) userAdjusted = true;
                    if (opts.auto && userAdjusted) return;
                    if (opts.nav) userAdjusted = false;
                    finishSnap(name, opts.animate !== false);
                };
                window.__mapfixCycleSheet = () => {
                    const order = ['peek', 'half', 'full'];
                    const next = order[Math.min(order.indexOf(snap) + 1, order.length - 1)];
                    window.__mapfixSetSheetSnap(next, { fromUser: true, animate: true });
                };
                window.__mapfixRelayoutSheet = () => {
                    if (!isMobileLayout()) {
                        sidebar.style.transform = '';
                        sidebar.style.transition = '';
                        return;
                    }
                    paint(snapY(snap), false);
                };

                function setMapTouch(on) {
                    if (!map || !map.dragging) return;
                    if (on) {
                        if (!map.dragging.enabled()) map.dragging.enable();
                        if (map.touchZoom && !map.touchZoom.enabled()) map.touchZoom.enable();
                        if (map.doubleClickZoom && !map.doubleClickZoom.enabled()) map.doubleClickZoom.enable();
                    } else {
                        if (map.dragging.enabled()) map.dragging.disable();
                        if (map.touchZoom && map.touchZoom.enabled()) map.touchZoom.disable();
                        if (map.doubleClickZoom && map.doubleClickZoom.enabled()) map.doubleClickZoom.disable();
                    }
                }
                function isScrollableEl(el) {
                    if (!el || el.nodeType !== 1) return false;
                    const style = window.getComputedStyle(el);
                    const oy = style.overflowY;
                    if (oy !== 'auto' && oy !== 'scroll' && oy !== 'overlay') return false;
                    return el.scrollHeight > el.clientHeight + 2;
                }
                function pickScroller(target) {
                    let node = target && target.nodeType === 1 ? target : target && target.parentElement;
                    while (node && node !== sidebar) {
                        if (isScrollableEl(node)) return node;
                        node = node.parentElement;
                    }
                    if (State.selectedLocation) {
                        const inner = document.querySelector('#sidebar-detail-view.show .profile-more-body');
                        if (isScrollableEl(inner)) return inner;
                        const body = document.getElementById('detailBodyContent');
                        if (isScrollableEl(body)) return body;
                        const host = document.querySelector('#app-shell.showing-location .sheet-body-host');
                        if (isScrollableEl(host)) return host;
                        return body || document.getElementById('detailHeaderContent');
                    }
                    if (sidebarContent && sidebarContent.style.display !== 'none') return sidebarContent;
                    return catalogNav;
                }
                function nearest(y, vel, travel) {
                    const points = [['full', snapY('full')], ['half', snapY('half')], ['peek', snapY('peek')]];
                    const capped = Math.abs(travel) < 28 ? 0 : Math.max(-0.85, Math.min(0.85, vel));
                    const projected = y + capped * 150;
                    let best = 'peek';
                    let dist = Infinity;
                    points.forEach(([name, ty]) => {
                        const d = Math.abs(ty - projected);
                        if (d < dist) { dist = d; best = name; }
                    });
                    return best;
                }
                function onDown(e) {
                    if (!isMobileLayout() || (e.pointerType === 'mouse' && e.button !== 0)) return;
                    if (!sidebar.contains(e.target)) return;
                    pointerId = e.pointerId;
                    dragging = true;
                    mode = null;
                    startY = e.clientY;
                    startX = e.clientX;
                    startTranslate = translate;
                    gestureOrigin = translate;
                    samples.length = 0;
                    samples.push({ y: e.clientY, t: performance.now() });
                    scroller = pickScroller(e.target);
                    setMapTouch(false);
                    shell.classList.add('sheet-interacting');
                    if (e.target.closest('a, button, input, textarea, select, label, .sheet-chip-menu')) {
                        mode = 'ui';
                    }
                    window.addEventListener('pointermove', onMove);
                    window.addEventListener('pointerup', onUp);
                    window.addEventListener('pointercancel', onUp);
                }
                function onMove(e) {
                    if (!dragging || e.pointerId !== pointerId) return;
                    const now = performance.now();
                    samples.push({ y: e.clientY, t: now });
                    while (samples.length && now - samples[0].t > 90) samples.shift();
                    const dy = e.clientY - startY;
                    const dx = e.clientX - startX;
                    if (mode === 'ui') return;
                    const fromChrome = !!(e.target && e.target.closest && e.target.closest('#sheetHandle, .sheet-head-row'));
                    const atTop = !scroller || scroller.scrollTop <= 1;
                    const canScroll = scroller && scroller.scrollHeight > scroller.clientHeight + 4;
                    if (mode === null) {
                        if (Math.abs(dy) < 2 && Math.abs(dx) < 2) return;
                        const horizontal = e.target && e.target.closest && e.target.closest('.category-strip, .sheet-chip-row, .hotline-filter-bar');
                        if (horizontal && Math.abs(dx) > Math.abs(dy)) {
                            mode = 'ui';
                            return;
                        }
                        if (fromChrome || (dy > 0 && atTop) || !canScroll) mode = 'sheet';
                        else mode = 'scroll';
                        if (mode === 'sheet') {
                            try { sidebar.setPointerCapture(e.pointerId); } catch (_) {}
                            sidebar.style.touchAction = 'none';
                        }
                    }
                    if (mode === 'scroll') {
                        const prevY = samples.length >= 2 ? samples[samples.length - 2].y : e.clientY;
                        if (atTop && e.clientY - prevY > 0.5) {
                            mode = 'sheet';
                            startY = e.clientY;
                            startTranslate = translate;
                            try { sidebar.setPointerCapture(e.pointerId); } catch (_) {}
                            sidebar.style.touchAction = 'none';
                            if (scroller) scroller.style.overflowY = 'hidden';
                        } else {
                            return;
                        }
                    }
                    if (mode !== 'sheet') return;
                    if (snap === 'full' && atTop && canScroll && dy < -2 && translate <= snapY('full') + 1) {
                        mode = 'scroll';
                        if (scroller) {
                            scroller.style.overflowY = '';
                            scroller.scrollTop += 8;
                        }
                        try { sidebar.releasePointerCapture(e.pointerId); } catch (_) {}
                        return;
                    }
                    if (e.cancelable) e.preventDefault();
                    e.stopPropagation();
                    const minY = snapY('full');
                    const peek = snapY('peek');
                    let next = startTranslate + (e.clientY - startY);
                    if (next < minY) next = minY;
                    if (next > peek) next = peek + (next - peek) * 0.28;
                    if (raf) cancelAnimationFrame(raf);
                    const y = next;
                    raf = requestAnimationFrame(() => {
                        raf = 0;
                        paint(y, false);
                    });
                }
                function onUp(e) {
                    if (pointerId != null && e && e.pointerId != null && e.pointerId !== pointerId) return;
                    window.removeEventListener('pointermove', onMove);
                    window.removeEventListener('pointerup', onUp);
                    window.removeEventListener('pointercancel', onUp);
                    const wasSheet = mode === 'sheet';
                    dragging = false;
                    pointerId = null;
                    mode = null;
                    sidebar.style.touchAction = '';
                    if (scroller) scroller.style.overflowY = '';
                    shell.classList.remove('sheet-interacting');
                    setMapTouch(true);
                    if (raf) cancelAnimationFrame(raf);
                    raf = 0;
                    if (!wasSheet || !isMobileLayout()) return;
                    suppressSheetClick = true;
                    suppressMapClose = true;
                    setTimeout(() => { suppressMapClose = false; }, 400);
                    let vel = 0;
                    if (samples.length >= 2) {
                        const a = samples[0];
                        const b = samples[samples.length - 1];
                        if (b.t - a.t >= 16) vel = (b.y - a.y) / (b.t - a.t);
                    }
                    userAdjusted = true;
                    const dragged = translate - gestureOrigin;
                    const openH = Math.max(1, viewH() * 0.92 - snapY(snap));
                    const flickDown = vel > 0.7 && dragged > 28;
                    if (!State.selectedLocation && snap !== 'peek' && (dragged > openH * 0.25 || flickDown)) {
                        finishSnap('peek', true);
                        const listBtn = document.getElementById('uxViewToggle');
                        if (listBtn) {
                            listBtn.setAttribute('aria-pressed', 'false');
                            listBtn.textContent = 'Список';
                        }
                        return;
                    }
                    finishSnap(nearest(translate, vel, dragged), true);
                }
                sidebar.addEventListener('pointerdown', onDown);
                sidebar.addEventListener('touchmove', (e) => {
                    if (mode === 'sheet') {
                        if (e.cancelable) e.preventDefault();
                        e.stopPropagation();
                    }
                }, { passive: false });
                window.addEventListener('resize', () => window.__mapfixRelayoutSheet());
                if (isMobileLayout()) finishSnap('peek', false);
            }

            function updateNavBackButton() {
                const labelEl = document.getElementById('navBackLabel');
                if (!labelEl) return;
                let label = 'Назад';
                if (State.locationSearchQuery) label = 'До пошуку';
                else if (State.service) label = 'До послуг';
                else if (State.subcategory) label = 'До підкатегорій';
                else if (State.category) label = 'До категорій';
                labelEl.textContent = label;
                navBackBtn.setAttribute('aria-label', label);
            }

            function enterDetailDive() {
                State.detailMode = 'dive';
                const detailView = document.getElementById('sidebar-detail-view');
                detailView.classList.add('show', 'mode-dive');
                detailView.classList.remove('mode-preview');
                appShell.classList.add('showing-location');
                if (isMobileLayout()) {
                    appShell.classList.add('sheet-expanded', 'sheet-dive');
                    appShell.classList.remove('sheet-browse', 'sheet-peek');
                    revealMobileSheet('full');
                }
                setTimeout(() => {
                    const body = document.getElementById('detailBodyContent');
                    if (body) body.scrollTop = 0;
                    map.invalidateSize();
                }, 80);
                setTimeout(() => map.invalidateSize(), 420);
            }

            function enterDetailPreview() {
                State.detailMode = 'preview';
                const detailView = document.getElementById('sidebar-detail-view');
                detailView.classList.add('show', 'mode-preview');
                detailView.classList.remove('mode-dive');
                appShell.classList.add('showing-location', 'sheet-peek');
                appShell.classList.remove('sheet-dive', 'sheet-browse');
                if (isMobileLayout()) revealMobileSheet('peek');
                setTimeout(() => map.invalidateSize(), 80);
                setTimeout(() => map.invalidateSize(), 420);
            }

            window.diveIntoSelectedDetail = function () {
                if (!State.selectedLocation) return;
                trackLocationClick(State.selectedLocation.id, 'dive');
                openMasterDetail(State.selectedLocation.id, { mode: 'dive', forceMode: true });
            };

            const detailViewEl = document.getElementById('sidebar-detail-view');
            const sidebarEl = document.getElementById('sidebar');
            const sheetHandleEl = document.getElementById('sheetHandle');
            let suppressDetailClick = false;
            let suppressSheetClick = false;
            let cardDragStartY = 0;
            let cardDragArmed = false;
            let cardDragMoved = false;
            let cardPointerId = null;
            const SHEET_DRAG_THRESHOLD = 16;

            function resetSheetGestureFlags() {
                cardDragMoved = false;
                cardDragArmed = false;
                cardPointerId = null;
                if (typeof sheetDragging !== 'undefined') sheetDragging = false;
            }
            detailViewEl.addEventListener('click', (e) => {
                if (suppressDetailClick) {
                    suppressDetailClick = false;
                    return;
                }
                if (cardDragMoved) return;
                if (State.detailMode !== 'preview' || !State.selectedLocation) return;
                if (e.target.closest('a, button, input, textarea, select, label, .map-preview-claimbox, #previewClaimSlot')) return;
                diveIntoSelectedDetail();
            });
            function cardSheetIsOpen() {
                return Boolean(
                    State.selectedLocation &&
                    (State.detailMode === 'preview' || State.detailMode === 'dive')
                );
            }
            function beginCardDrag(e) {
                if (!isMobileLayout() || window.__mapfixSheetReady || !cardSheetIsOpen()) return;
                if (e.pointerType === 'mouse' && e.button !== 0) return;
                if (e.target.closest('a, button, input, textarea, select, label, .map-preview-claimbox, #previewClaimSlot')) return;
                const scroller = document.querySelector('#app-shell.showing-location .sheet-body-host');
                const inBody = e.target.closest('#detailBodyContent');
                if (inBody && scroller && scroller.scrollTop > 8) return;
                cardDragArmed = true;
                cardDragMoved = false;
                cardPointerId = e.pointerId;
                cardDragStartY = e.clientY;
                sidebarEl.style.transition = 'none';
                if (e.currentTarget.setPointerCapture) {
                    try { e.currentTarget.setPointerCapture(e.pointerId); } catch (_) {}
                }
            }
            function moveCardDrag(e) {
                if (!cardDragArmed || e.pointerId !== cardPointerId) return;
                const dy = e.clientY - cardDragStartY;
                if (dy <= 0) return;
                cardDragMoved = dy > 10;
                if (e.cancelable) e.preventDefault();
                sidebarEl.style.transform = 'translateY(' + Math.min(dy, 420) + 'px)';
                positionPinLink();
            }
            function finishCardDrag(e) {
                if (!cardDragArmed || (e && e.pointerId != null && e.pointerId !== cardPointerId)) return;
                const dy = (e && typeof e.clientY === 'number' ? e.clientY : cardDragStartY) - cardDragStartY;
                const moved = cardDragMoved || dy > 10;
                const releaseEl = e && e.currentTarget;
                const releaseId = e && e.pointerId;
                resetSheetGestureFlags();
                if (moved) suppressSheetClick = true;
                if (releaseEl && releaseEl.releasePointerCapture && releaseId != null) {
                    try { releaseEl.releasePointerCapture(releaseId); } catch (_) {}
                }
                if (dy > 64) {
                    suppressDetailClick = true;
                    sidebarEl.style.transition = 'transform 0.18s ease';
                    sidebarEl.style.transform = 'translateY(110%)';
                    const followSheet = (frames) => {
                        positionPinLink();
                        if (frames > 0) requestAnimationFrame(() => followSheet(frames - 1));
                    };
                    followSheet(8);
                    window.setTimeout(() => {
                        sidebarEl.style.transition = '';
                        sidebarEl.style.transform = '';
                        lowerOpenCard();
                    }, 180);
                    return;
                }
                sidebarEl.style.transition = 'transform 0.18s ease';
                sidebarEl.style.transform = '';
                positionPinLink();
            }
            // One capture target per gesture. Header sits inside the detail view,
            // so a second listener there stole setPointerCapture and dropped pointerup.
            [sheetHandleEl, detailViewEl].forEach((el) => {
                if (!el) return;
                el.addEventListener('pointerdown', beginCardDrag);
                el.addEventListener('pointermove', moveCardDrag);
                el.addEventListener('pointerup', finishCardDrag);
                el.addEventListener('pointercancel', finishCardDrag);
            });

            function pulseSheetContent() {
                sidebarListView.classList.remove('sheet-content-enter');
                void sidebarListView.offsetWidth;
                sidebarListView.classList.add('sheet-content-enter');
            }

            function getCatalogClicks(key) {
                return Number((window.catalogClicks || {})[key]) || 0;
            }

            function catClickKey(catKey) {
                return 'cat:' + catKey;
            }

            function subClickKey(catKey, subKey) {
                return 'sub:' + catKey + ':' + subKey;
            }

            function svcClickKey(catKey, subKey, serviceName) {
                return (
                    'svc:' +
                    catKey +
                    ':' +
                    subKey +
                    ':' +
                    String(serviceName || '')
                      .trim()
                      .toLowerCase()
                );
            }

            function sortByClicksThenName(entries, getKey, getName) {
                return [...entries].sort((a, b) => {
                    const ca = getCatalogClicks(getKey(a));
                    const cb = getCatalogClicks(getKey(b));
                    if (cb !== ca) return cb - ca;
                    return String(getName(a) || '').localeCompare(String(getName(b) || ''), 'uk');
                });
            }

            function trackCatalogClick(payload) {
                let key = '';
                if (payload.type === 'category') key = catClickKey(payload.categoryKey);
                else if (payload.type === 'subcategory') {
                    key = subClickKey(payload.categoryKey, payload.subcategoryKey);
                } else if (payload.type === 'service') {
                    key = svcClickKey(payload.categoryKey, payload.subcategoryKey, payload.serviceName);
                }
                if (key) {
                    window.catalogClicks = window.catalogClicks || {};
                    window.catalogClicks[key] = getCatalogClicks(key) + 1;
                }
                fetch('/api/catalog/click', {
                    method: 'POST',
                    credentials: 'same-origin',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(Object.assign({}, payload, analyticsBody())),
                }).catch(() => {});
            }

            function analyticsContext() {
                try {
                    if (window.MapfixAnalytics && typeof window.MapfixAnalytics.context === 'function') {
                        return window.MapfixAnalytics.context() || {};
                    }
                } catch (_) {}
                let sid;
                try { sid = localStorage.getItem('mf_sid') || undefined; } catch (_) {}
                return { sid, path: location.pathname || '/' };
            }

            function analyticsBody() {
                const ctx = analyticsContext();
                const body = { path: ctx.path || location.pathname || '/' };
                if (ctx.sid) body.sid = ctx.sid;
                if (ctx.utm) body.utm = ctx.utm;
                if (ctx.ref) body.ref = ctx.ref;
                if (ctx.meta && Object.keys(ctx.meta).length) body.meta = ctx.meta;
                return body;
            }

            const searchLogKeys = [];
            function logAnalyticsSearch(query, source, resultCount, extra) {
                const q = String(query || '').trim();
                if (q.length < 2 || typeof window.MapfixAnalytics?.search !== 'function') return;
                const n = Math.max(0, Math.min(32767, Math.round(Number(resultCount) || 0)));
                const src = String(source || 'catalog');
                const route = extra && extra.router ? String(extra.router) : '';
                const key = src + '\n' + q.toLocaleLowerCase('uk-UA') + '\n' + n + '\n' + route;
                if (searchLogKeys.includes(key)) return;
                searchLogKeys.push(key);
                if (searchLogKeys.length > 300) searchLogKeys.splice(0, 100);
                window.MapfixAnalytics.search(q, src, n > 0, n, extra || null);
            }

            function countVisibleMatches() {
                return (window.mockLocations || []).filter((loc) => locationMatchesMapFilter(loc)).length;
            }

            function countCatalogMatches(category, subcategory, service) {
                return (window.mockLocations || []).filter((loc) => {
                    if (category && loc.cat !== category) return false;
                    if (subcategory && !locationInSubcategory(loc, category, subcategory)) return false;
                    if (service && !locationOffersService(loc, service)) return false;
                    return true;
                }).length;
            }

            function withTrackingQuery(href) {
                try {
                    if (window.MapfixAnalytics && typeof window.MapfixAnalytics.withTracking === 'function') {
                        return window.MapfixAnalytics.withTracking(href);
                    }
                } catch (_) {}
                return href;
            }

            function trackLocationClick(locationId, type) {
                const id = String(locationId || '').trim();
                const t = String(type || '').trim();
                if (!id || !t) return;
                // analyticsBody uses MapfixAnalytics.context(), which reads the
                // 30-day first-touch store (mf_utm_first) when this tab has no UTM.
                fetch('/api/locations/' + encodeURIComponent(id) + '/click', {
                    method: 'POST',
                    credentials: 'same-origin',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(Object.assign({ type: t }, analyticsBody())),
                    keepalive: true,
                }).catch(() => {});
            }
            window.trackLocationClick = trackLocationClick;

            function renderRecentViewed() {
                const box = document.getElementById('recentViewed');
                const listEl = document.getElementById('recentViewedList');
                if (!box || !listEl) return;
                const items = window.MapfixAnalytics?.readRecent?.() || [];
                const cardOpen = State.selectedLocation || /^\/p\/[^/]+$/.test(location.pathname);
                if (!items.length || cardOpen) {
                    box.hidden = true;
                    listEl.innerHTML = '';
                    return;
                }
                listEl.innerHTML = items
                    .map(
                        (item) =>
                            `<button type="button" class="recent-viewed-item" data-recent-id="${escapeHtml(item.id)}">${escapeHtml(item.title)}</button>`
                    )
                    .join('');
                box.hidden = false;
            }

            document.getElementById('recentViewed')?.addEventListener('click', (event) => {
                const btn = event.target.closest('[data-recent-id]');
                if (!btn) return;
                const id = btn.getAttribute('data-recent-id');
                if (id && window.openMasterDetail) window.openMasterDetail(id);
            });

            // ПК з мишкою: смуга категорій і «Ви дивились» прокручуються колесом,
            // перетягуванням, стрілками й клавіатурою. На телефоні (≤768px) і
            // на сенсорних екранах нічого не змінюється: там працює свайп.
            const desktopStripScrollMq = window.matchMedia('(min-width: 769px) and (hover: hover) and (pointer: fine)');
            function stripScrollTo(el, left, smooth) {
                const max = Math.max(0, el.scrollWidth - el.clientWidth);
                const target = Math.max(0, Math.min(max, left));
                try {
                    el.scrollTo({ left: target, behavior: smooth ? 'smooth' : 'instant' });
                } catch (_) {
                    el.scrollLeft = target;
                }
            }
            function enableDesktopStripScroll(el, onChange) {
                if (!el) return;
                const DRAG_THRESHOLD = 5;
                let drag = null;
                let suppressClick = false;

                el.addEventListener('wheel', (e) => {
                    if (!desktopStripScrollMq.matches || e.ctrlKey) return;
                    if (Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return; // трекпад уже крутить вбік сам
                    const max = el.scrollWidth - el.clientWidth;
                    if (max <= 1) return;
                    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? el.clientWidth : 1;
                    const delta = e.deltaY * unit;
                    const canScroll = delta > 0 ? el.scrollLeft < max - 1 : el.scrollLeft > 1;
                    if (!canScroll) return; // на краю віддаємо прокрутку списку
                    e.preventDefault();
                    stripScrollTo(el, el.scrollLeft + delta, false);
                }, { passive: false });

                el.addEventListener('pointerdown', (e) => {
                    if (!desktopStripScrollMq.matches || e.pointerType !== 'mouse' || e.button !== 0) return;
                    if (el.scrollWidth - el.clientWidth <= 1) return;
                    drag = { id: e.pointerId, x: e.clientX, left: el.scrollLeft, moved: false };
                });
                el.addEventListener('pointermove', (e) => {
                    if (!drag || e.pointerId !== drag.id) return;
                    const dx = e.clientX - drag.x;
                    if (!drag.moved) {
                        if (Math.abs(dx) <= DRAG_THRESHOLD) return;
                        drag.moved = true;
                        el.classList.add('is-drag-scrolling');
                        try { el.setPointerCapture(e.pointerId); } catch (_) {}
                    }
                    e.preventDefault();
                    stripScrollTo(el, drag.left - dx, false);
                });
                const endDrag = (e) => {
                    if (!drag || (e && e.pointerId !== drag.id)) return;
                    if (drag.moved) {
                        suppressClick = true;
                        setTimeout(() => { suppressClick = false; }, 0);
                        el.classList.remove('is-drag-scrolling');
                        try { el.releasePointerCapture(drag.id); } catch (_) {}
                    }
                    drag = null;
                };
                el.addEventListener('pointerup', endDrag);
                el.addEventListener('pointercancel', endDrag);
                el.addEventListener('lostpointercapture', endDrag);
                // Після перетягування клік не має відкривати чіп чи картку.
                el.addEventListener('click', (e) => {
                    if (!suppressClick) return;
                    suppressClick = false;
                    e.preventDefault();
                    e.stopPropagation();
                }, true);
                // Чіпи це посилання: без цього браузер почне тягнути саме посилання.
                el.addEventListener('dragstart', (e) => {
                    if (desktopStripScrollMq.matches) e.preventDefault();
                });

                el.addEventListener('keydown', (e) => {
                    if (!desktopStripScrollMq.matches || e.altKey || e.ctrlKey || e.metaKey) return;
                    const step = Math.max(120, Math.round(el.clientWidth * 0.5));
                    let left = null;
                    if (e.key === 'ArrowRight') left = el.scrollLeft + step;
                    else if (e.key === 'ArrowLeft') left = el.scrollLeft - step;
                    else if (e.key === 'Home' && e.target === el) left = 0;
                    else if (e.key === 'End' && e.target === el) left = el.scrollWidth;
                    if (left === null) return;
                    e.preventDefault();
                    stripScrollTo(el, left, true);
                });

                if (onChange) {
                    let raf = 0;
                    const schedule = () => {
                        if (raf) return;
                        raf = requestAnimationFrame(() => { raf = 0; onChange(); });
                    };
                    el.addEventListener('scroll', schedule, { passive: true });
                    window.addEventListener('resize', schedule);
                    if (typeof ResizeObserver === 'function') new ResizeObserver(schedule).observe(el);
                    if (typeof MutationObserver === 'function') new MutationObserver(schedule).observe(el, { childList: true });
                    if (desktopStripScrollMq.addEventListener) desktopStripScrollMq.addEventListener('change', schedule);
                    schedule();
                }
            }

            const categoryStripPrev = document.getElementById('categoryStripPrev');
            const categoryStripNext = document.getElementById('categoryStripNext');
            function updateCategoryStripArrows() {
                if (!categoryStripPrev || !categoryStripNext) return;
                const strip = document.getElementById('categoryStrip');
                if (!strip || !desktopStripScrollMq.matches) {
                    categoryStripPrev.hidden = true;
                    categoryStripNext.hidden = true;
                    return;
                }
                const max = strip.scrollWidth - strip.clientWidth;
                categoryStripPrev.hidden = !(max > 1 && strip.scrollLeft > 1);
                categoryStripNext.hidden = !(max > 1 && strip.scrollLeft < max - 1);
            }
            [[categoryStripPrev, -1], [categoryStripNext, 1]].forEach(([btn, dir]) => {
                btn?.addEventListener('click', () => {
                    const strip = document.getElementById('categoryStrip');
                    if (!strip) return;
                    stripScrollTo(strip, strip.scrollLeft + dir * Math.round(strip.clientWidth * 0.8), true);
                });
            });
            enableDesktopStripScroll(document.getElementById('categoryStrip'), updateCategoryStripArrows);
            enableDesktopStripScroll(document.getElementById('recentViewedList'));

            const QUICK_CHIP_DEFS = [
                { label: 'Сантехнік', cat: 'home', sub: 'plumber' },
                { label: 'Електрик', cat: 'home', sub: 'electrician' },
                { label: 'СТО', cat: 'auto', sub: 'auto_repair' },
                { label: 'Шиномонтаж', cat: 'auto', sub: 'tyres' },
                { label: 'Краса', cat: 'beauty' },
                { label: 'Ремонт техніки', cat: 'repair', sub: 'appliances' },
                { label: 'Майстер', cat: 'home', sub: 'handyman' },
                { label: 'Автомийка', cat: 'auto', sub: 'wash' },
            ];
            let moreOpen = false;
            let moreGroup = null;

            const CATEGORY_CHIP_LABELS = {
                beauty: 'Краса',
                auto: 'Авто',
                repair: 'Ремонт',
                pets: 'Тварини',
                home: 'Дім',
                education: 'Освіта',
                sport: 'Спорт',
                rental: 'Оренда',
                medical: 'Медицина',
                food: 'Їжа',
                furniture: 'Меблі',
            };

            function chipHref(catKey, subKey) {
                const area = State.area ? encodeURIComponent(State.area) + '/' : '';
                if (subKey) return '/kyiv/' + area + encodeURIComponent(catKey) + '/' + encodeURIComponent(subKey);
                return categoryHref(catKey);
            }

            function quickChips() {
                const catalog = window.masterCatalog || {};
                const chips = [];
                const covered = new Set();
                QUICK_CHIP_DEFS.forEach((def) => {
                    const cat = catalog[def.cat];
                    if (!cat) return;
                    if (def.sub && !cat.subcats?.[def.sub]) return;
                    chips.push(def);
                    covered.add(def.cat);
                });
                Object.keys(catalog).forEach((catKey) => {
                    if (covered.has(catKey)) return;
                    chips.push({
                        label: CATEGORY_CHIP_LABELS[catKey] || categoryLabel(catalog[catKey]?.name || catKey),
                        cat: catKey,
                    });
                });
                return chips;
            }

            function handleQuickChip(catKey, subKey) {
                seoListingTouched = true;
                const same =
                    State.category === catKey &&
                    (State.subcategory || null) === (subKey || null) &&
                    !State.service &&
                    !State.locationSearchQuery;
                if (same) {
                    resetToHome();
                    return;
                }
                trackCatalogClick(
                    subKey
                        ? { type: 'subcategory', categoryKey: catKey, subcategoryKey: subKey }
                        : { type: 'category', categoryKey: catKey }
                );
                State.locationSearchQuery = '';
                const searchField = document.getElementById('searchInput');
                if (searchField) searchField.value = '';
                hideSearchSuggest();
                State.aiSuggestions = [];
                State.category = catKey;
                State.subcategory = subKey || null;
                State.service = null;
                State.selectedLocation = null;
                State.detailMode = null;
                closeMasterDetail();
                revealMobileSheet('half');
                commitSheetNavigation();
                syncUI();
            }

            function primaryChips() {
                const tax = window.__mapfixTaxonomy;
                const defs = Array.isArray(tax?.chips) && tax.chips.length ? tax.chips : QUICK_CHIP_DEFS.slice(0, 7);
                const catalog = window.masterCatalog || {};
                return defs.filter((def) => {
                    const cat = catalog[def.cat];
                    if (!cat) return false;
                    if (def.sub && !cat.subcats?.[def.sub]) return false;
                    return true;
                }).slice(0, 7);
            }

            function countMasters(catKey, subKey) {
                return (window.mockLocations || []).filter((loc) => {
                    if (loc.cat !== catKey) return false;
                    if (!subKey) return true;
                    return getLocSubcats(loc).includes(subKey);
                }).length;
            }

            function groupRows(group) {
                const rows = [];
                const seen = new Set();
                (group.categories || []).forEach((cat) => {
                    (cat.subs || []).forEach((sub) => {
                        const id = cat.key + '/' + sub.key;
                        if (seen.has(id)) return;
                        seen.add(id);
                        rows.push({ cat: cat.key, sub: sub.key, name: sub.name });
                    });
                    const live = window.masterCatalog?.[cat.key]?.subcats || {};
                    Object.keys(live).forEach((subKey) => {
                        const id = cat.key + '/' + subKey;
                        if (seen.has(id)) return;
                        const subData = live[subKey];
                        if (catalogSubIsDiscreet(subData, cat.key, subKey)) return;
                        seen.add(id);
                        rows.push({ cat: cat.key, sub: subKey, name: subData?.name || subKey });
                    });
                });
                return rows;
            }

            function renderCategoryMore() {
                const panel = document.getElementById('categoryMore');
                const groups = window.__mapfixTaxonomy?.groups;
                if (!panel) return;
                if (!moreOpen || !Array.isArray(groups) || !groups.length) {
                    panel.hidden = true;
                    panel.innerHTML = '';
                    return;
                }
                panel.hidden = false;
                panel.innerHTML = '';
                groups.forEach((group) => {
                    const btn = document.createElement('button');
                    btn.type = 'button';
                    btn.className = 'category-chip' + (moreGroup === group.id ? ' active' : '');
                    btn.textContent = group.name;
                    btn.addEventListener('click', () => {
                        moreGroup = moreGroup === group.id ? null : group.id;
                        renderCategoryMore();
                    });
                    panel.appendChild(btn);
                });
                const open = groups.find((group) => group.id === moreGroup);
                if (!open) return;
                const label = document.createElement('p');
                label.className = 'category-more-label';
                label.textContent = open.name;
                panel.appendChild(label);
                groupRows(open).forEach((row) => {
                    const count = countMasters(row.cat, row.sub);
                    const link = document.createElement('a');
                    link.href = chipHref(row.cat, row.sub);
                    link.className = 'category-chip' + (count ? '' : ' is-empty') +
                        (State.category === row.cat && State.subcategory === row.sub ? ' active' : '');
                    link.textContent = count ? row.name : row.name + ' · поки немає';
                    link.addEventListener('click', (e) => {
                        e.preventDefault();
                        moreOpen = false;
                        renderCategoryStrip();
                        handleQuickChip(row.cat, row.sub);
                    });
                    panel.appendChild(link);
                });
            }

            function renderCategoryStrip() {
                categoryStrip.innerHTML = '';
                const chips = primaryChips();
                const useGroups = Array.isArray(window.__mapfixTaxonomy?.groups) && window.__mapfixTaxonomy.groups.length;
                if (!chips.length && !useGroups) {
                    categoryStrip.innerHTML = '<p class="nav-hint" style="padding:8px 16px">Каталог порожній</p>';
                    renderCategoryMore();
                    return;
                }

                chips.forEach((chip) => {
                    const active =
                        State.category === chip.cat &&
                        (chip.sub ? State.subcategory === chip.sub : !State.subcategory);
                    const link = document.createElement('a');
                    link.href = chipHref(chip.cat, chip.sub);
                    link.className = 'category-chip' + (active ? ' active' : '');
                    link.textContent = chip.label;
                    link.addEventListener('click', (e) => {
                        e.preventDefault();
                        moreOpen = false;
                        handleQuickChip(chip.cat, chip.sub || null);
                    });
                    categoryStrip.appendChild(link);
                });

                if (useGroups && categoryStrip.childElementCount < 8) {
                    const more = document.createElement('button');
                    more.type = 'button';
                    more.className = 'category-chip category-chip-more' + (moreOpen ? ' active' : '');
                    more.textContent = 'Більше';
                    more.setAttribute('aria-expanded', moreOpen ? 'true' : 'false');
                    more.addEventListener('click', (e) => {
                        e.preventDefault();
                        moreOpen = !moreOpen;
                        if (!moreOpen) moreGroup = null;
                        else revealMobileSheet('full');
                        renderCategoryStrip();
                    });
                    categoryStrip.appendChild(more);
                }
                renderCategoryMore();

                const activeChip = categoryStrip.querySelector('.category-chip.active');
                if (activeChip) {
                    // Only the chip row may scroll. Element.scrollIntoView walks every
                    // ancestor, and on mobile that sets #app-shell.scrollLeft when the
                    // header is a few pixels wider than the viewport — the whole sheet
                    // and the map buttons shift left. inline/block nearest keeps a chip
                    // that is already visible from moving, and overflow-x:clip on
                    // html/body/#app-shell/#sidebar stops those from scrolling at all.
                    activeChip.scrollIntoView({ inline: 'nearest', block: 'nearest' });
                }
            }

            document.getElementById('sortSelect').addEventListener('change', (e) => { State.sortType = e.target.value; renderLocationList(); syncSheetChrome(); });

            (function initSheetMenus() {
                const radiusMenu = document.getElementById('radiusMenu');
                const sortMenu = document.getElementById('sortMenu');
                const radiusChip = document.getElementById('radiusChip');
                const sortChip = document.getElementById('sortChip');
                if (!radiusMenu || !sortMenu || radiusMenu.childElementCount) return;
                [['', 'Усі'], ['0.5', '500 м'], ['1', '1 км'], ['3', '3 км'], ['5', '5 км'], ['10', '10 км']].forEach(([value, label]) => {
                    const btn = document.createElement('button');
                    btn.type = 'button';
                    btn.setAttribute('data-radius', value);
                    btn.textContent = label;
                    btn.addEventListener('click', () => {
                        State.radiusKm = value ? Number(value) : null;
                        radiusMenu.hidden = true;
                        radiusChip.setAttribute('aria-expanded', 'false');
                        syncUI();
                    });
                    radiusMenu.appendChild(btn);
                });
                [['distance', 'За відстанню'], ['rating', 'За рейтингом'], ['price', 'За ціною']].forEach(([value, label]) => {
                    const btn = document.createElement('button');
                    btn.type = 'button';
                    btn.setAttribute('data-sort', value);
                    btn.textContent = label;
                    btn.addEventListener('click', () => {
                        State.sortType = value;
                        const select = document.getElementById('sortSelect');
                        if (select) select.value = value;
                        sortMenu.hidden = true;
                        sortChip.setAttribute('aria-expanded', 'false');
                        syncUI();
                    });
                    sortMenu.appendChild(btn);
                });
                function toggleMenu(chip, menu, other) {
                    const open = menu.hidden;
                    radiusMenu.hidden = true;
                    sortMenu.hidden = true;
                    radiusChip.setAttribute('aria-expanded', 'false');
                    sortChip.setAttribute('aria-expanded', 'false');
                    if (other) other.hidden = true;
                    menu.hidden = !open;
                    chip.setAttribute('aria-expanded', menu.hidden ? 'false' : 'true');
                    chip.classList.toggle('is-open', !menu.hidden);
                }
                radiusChip.addEventListener('click', (e) => {
                    e.stopPropagation();
                    toggleMenu(radiusChip, radiusMenu, sortMenu);
                });
                sortChip.addEventListener('click', (e) => {
                    e.stopPropagation();
                    toggleMenu(sortChip, sortMenu, radiusMenu);
                });
                document.addEventListener('pointerdown', (e) => {
                    if (!e.target.closest('#sheetChipRow')) {
                        radiusMenu.hidden = true;
                        sortMenu.hidden = true;
                        radiusChip.classList.remove('is-open');
                        sortChip.classList.remove('is-open');
                    }
                });
            })();
            document.getElementById('onlyOpenCheckbox').addEventListener('change', (e) => { State.onlyOpen = e.target.checked; syncUI(); });
            document.getElementById('onlyPhoneCheckbox')?.addEventListener('change', (e) => { State.onlyPhone = e.target.checked; syncUI(); });
            document.getElementById('onlyPriceCheckbox')?.addEventListener('change', (e) => { State.onlyPrice = e.target.checked; syncUI(); });
            document.getElementById('onlyRatedCheckbox')?.addEventListener('change', (e) => { State.onlyRated = e.target.checked; syncUI(); });
            navBackBtn.addEventListener('click', handleNavBack);

            function createNavItem(label, meta, onClick) {
                const el = document.createElement('div');
                el.className = 'nav-item';
                el.innerHTML = `
                    <div>
                        <h2 class="nav-item-title">${label}</h2>
                        ${meta ? `<div class="nav-item-meta">${meta}</div>` : ''}
                    </div>
                    <span class="nav-item-arrow"><i class="fa-solid fa-chevron-right"></i></span>`;
                el.addEventListener('click', onClick);
                return el;
            }

            function locationOffersService(loc, serviceName) {
                return loc.prices && Object.prototype.hasOwnProperty.call(loc.prices, serviceName);
            }

            function getLocSubcats(loc) {
                return Array.isArray(loc?.subcats) ? loc.subcats : [];
            }

            function catalogSubIsDiscreet(subData, categoryKey, subcategoryKey) {
                return Boolean(subData && subData.discreet);
            }

            function catalogItemIsDiscreet(item) {
                if (!item) return false;
                if (item.discreet) return true;
                const name = String(item.name || '').trim();
                return name === 'Еротичний масаж' || name === 'Nuru масаж' || name === 'Body massage';
            }

            function locationOffersDiscreetService(loc) {
                const names = [];
                if (loc && loc.prices && typeof loc.prices === 'object' && !Array.isArray(loc.prices)) {
                    names.push(...Object.keys(loc.prices));
                }
                if (loc && Array.isArray(loc.services)) names.push(...loc.services);
                if (names.some((name) => catalogItemIsDiscreet({ name }))) return true;
                const title = String(loc?.title || '');
                return /еротичн|эротичес|erotic|\bnuru\b|\bнуру\b|body\s*[- ]?massage/i.test(title);
            }

            function locationIsDiscreet(loc) {
                if (!loc) return false;
                if (locationOffersDiscreetService(loc)) return true;
                const cat = loc.cat;
                return getLocSubcats(loc).some((sub) =>
                    catalogSubIsDiscreet(window.masterCatalog?.[cat]?.subcats?.[sub], cat, sub)
                );
            }

            function searchQueryLooksForDiscreet(query) {
                const n = normalizeLocationSearch(query);
                if (!n || n === 'масаж' || n === 'массаж' || n === 'massage') return false;
                return /еротич|эротич|erotic|nuru|нуру|body\s*massage/.test(n);
            }

            function tidyCardTitle(title) {
                return String(title || '')
                    .replace(/\s+,/g, ',')
                    .replace(/\s+\./g, '.')
                    .replace(/\s+/g, ' ')
                    .trim();
            }

            function hasAwkwardCardTitle(title) {
                const raw = String(title || '');
                const text = tidyCardTitle(raw);
                if (!text) return false;
                if (/\s+,/.test(raw) || /\s+\./.test(raw)) return true;
                const letters = text.match(/\p{L}/gu) || [];
                if (!letters.length) return false;
                const cyrillic = letters.filter((ch) => /\p{Script=Cyrillic}/u.test(ch)).length;
                return cyrillic / letters.length < 0.35;
            }

            function cardClaimRegisterHref(loc) {
                const id = String(loc?.id || '').trim();
                const next = id ? '/p/' + encodeURIComponent(id) + '?claim=1' : '/';
                const params = new URLSearchParams();
                params.set('role', 'provider');
                params.set('utm_source', 'card_cta');
                params.set('next', next);
                const phone = String(loc?.phonePrefill || '').trim();
                if (phone) params.set('phone', phone.slice(0, 32));
                const title = String(loc?.title || '').trim().slice(0, 120);
                if (title) params.set('title', title);
                return '/register.html?' + params.toString();
            }

            function claimHrefFor(locationId) {
                const loc = (window.mockLocations || []).find((l) => l.id === locationId) || { id: locationId };
                const phone = String(document.getElementById('claimPhoneInput')?.value || '').trim();
                return cardClaimRegisterHref(Object.assign({}, loc, phone ? { phonePrefill: phone } : null));
            }

            function claimPhoneFormHtml(loc) {
                if (!loc || String(loc.phone || '').replace(/\D/g, '').length < 10) return '';
                const locIdEsc = escapeHtml(loc.id);
                return `<details class="card-claim-phone">
                    <summary>Підтвердити номером з картки</summary>
                    <form class="claim-phone-form" id="claimByPhoneForm" onsubmit="event.preventDefault(); event.stopPropagation(); submitClaimByPhone(event, '${locIdEsc}')">
                        <input type="tel" id="claimPhoneInput" inputmode="tel" autocomplete="tel" placeholder="+380XXXXXXXXX" required>
                        <p class="claim-phone-error" id="claimPhoneError" hidden></p>
                        <button type="submit" class="action-btn btn-claim" id="claimLocBtn">Надіслати номер</button>
                        <div class="claim-otp-box" hidden>
                            <p class="claim-otp-hint"></p>
                            <input type="text" class="claim-otp-input" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="Код з Telegram">
                            <button type="button" class="action-btn btn-claim claim-otp-btn" data-claim-otp="${locIdEsc}">Підтвердити код</button>
                        </div>
                        <p class="claim-phone-login">Уже є акаунт? <a href="${escapeHtml(claimLoginUrl(loc.id))}">Увійти</a></p>
                    </form>
                </details>`;
            }

            function cardClaimInviteHtml(loc) {
                if (!loc || loc.providerId) return '';
                const invite = loc.claimInvite && loc.claimInvite.show !== false ? loc.claimInvite : null;
                const title = invite?.title || 'Ваш бізнес уже представлений на MapFix';
                const stats = (invite?.stats || [])
                    .map((row) => `<p class="card-claim-stat">${escapeHtml(row.text)}</p>`)
                    .join('');
                const benefits = (invite?.benefits && invite.benefits.length
                    ? invite.benefits
                    : ['Редагувати інформацію й контакти', 'Додавати фото та послуги'])
                    .map((item) => `<li>${escapeHtml(item)}</li>`)
                    .join('');
                const note = invite?.note || 'Без абонплати та комісій за дзвінки';
                const cta = invite?.cta || 'Забрати картку';
                const sub = invite?.sub || 'Безкоштовно. Підтвердження дзвінком або кодом у Telegram';
                const tgHref = '/api/locations/' + encodeURIComponent(loc.id) + '/claim-telegram';
                return `<div class="card-claim-invite" data-claim-invite="1">
                    <p class="card-claim-title">${escapeHtml(title)}</p>
                    ${stats}
                    <ul class="card-claim-benefits">${benefits}</ul>
                    <p class="card-claim-note">${escapeHtml(note)}</p>
                    <div class="card-nearby-cta card-claim-cta">
                        <a class="card-nearby-btn card-claim-btn" href="${escapeHtml(cardClaimRegisterHref(loc))}" data-claim-cta="1" data-location-id="${escapeHtml(loc.id)}">${escapeHtml(cta)}</a>
                        <a class="card-nearby-btn card-claim-btn-tg" href="${escapeHtml(tgHref)}" data-claim-tg="1" data-location-id="${escapeHtml(loc.id)}">Забрати через Telegram</a>
                    </div>
                    <p class="card-claim-sub">${escapeHtml(sub)}</p>
                    ${claimPhoneFormHtml(loc)}
                    <p class="card-claim-result" data-claim-result hidden></p>
                </div>`;
            }

            function cardClaimDockHtml(loc) {
                if (!loc || loc.providerId) return '';
                const id = escapeHtml(loc.id);
                const tgHref = '/api/locations/' + encodeURIComponent(loc.id) + '/claim-telegram';
                return `<div class="card-claim-dock-inner">
                    <p class="card-claim-dock-label">Це ваш бізнес?</p>
                    <div class="card-claim-dock-actions">
                        <a class="card-nearby-btn card-claim-btn card-claim-dock-btn" href="${escapeHtml(cardClaimRegisterHref(loc))}" data-claim-cta="1" data-location-id="${id}">Забрати картку</a>
                        <a class="card-nearby-btn card-claim-btn-tg card-claim-dock-btn-tg" href="${escapeHtml(tgHref)}" data-claim-tg="1" data-location-id="${id}">Забрати через Telegram</a>
                    </div>
                    <p class="card-claim-result card-claim-dock-result" data-claim-result hidden></p>
                </div>`;
            }

            function syncClaimDock(loc, mode) {
                let dock = document.getElementById('detailClaimDock');
                if (!dock) {
                    const body = document.getElementById('detailBodyContent');
                    const host = body && body.parentElement;
                    if (!host) return;
                    dock = document.createElement('div');
                    dock.id = 'detailClaimDock';
                    dock.className = 'card-claim-dock';
                    dock.hidden = true;
                    host.insertBefore(dock, body);
                }
                const html = mode === 'preview' ? '' : cardClaimDockHtml(loc);
                dock.innerHTML = html;
                dock.hidden = !html;
            }

            function cardNearbyMastersHtml(loc) {
                const links = [
                    ['/kyiv/beauty/hair', 'Перукар'],
                    ['/kyiv/beauty/nails', 'Манікюр'],
                    ['/kyiv/repair', 'Ремонт'],
                ].map(([href, label]) => `<li><a href="${escapeHtml(href)}">${escapeHtml(label)}</a></li>`).join('');
                return `<section class="card-nearby" aria-label="Шукаєте майстра поруч?">
                    <h4 class="section-title">Шукаєте майстра поруч?</h4>
                    <ul class="card-nearby-links">${links}</ul>
                    ${cardClaimInviteHtml(loc)}
                </section>`;
            }


            function locationInSubcategory(loc, categoryKey, subcategoryKey) {
                if (!categoryKey || !subcategoryKey) return true;
                if (getLocSubcats(loc).includes(subcategoryKey)) return true;
                const items =
                    window.masterCatalog?.[categoryKey]?.subcats?.[subcategoryKey]?.items || [];
                return items.some((srv) => srv?.name && locationOffersService(loc, srv.name));
            }

            const SERVICE_FALLBACK_NOTE = 'Точної послуги в картках немає, ось майстри цієї категорії поруч';

            /** Exact price, or any card of this subcategory (imported masters often have an empty price list). */
            function locationMatchesSelectedService(loc) {
                if (!State.service || State.serviceFallback) return true;
                if (locationOffersService(loc, State.service.name)) return true;
                if (State.subcategory && locationInSubcategory(loc, State.category, State.subcategory)) return true;
                return false;
            }

            /**
             * No card in this area prices the chosen service.
             * branch — keep the subcategory. category — subcategory is empty, keep the category.
             */
            function resolveServiceFallback() {
                State.serviceFallback = null;
                if (!State.service || !Array.isArray(window.mockLocations)) {
                    if (!State.service) State.searchNote = '';
                    return;
                }
                const inAreaCategory = (loc) => {
                    if (State.area && !locationMatchesArea(loc, State.area)) return false;
                    if (State.category && loc.cat !== State.category) return false;
                    return true;
                };
                const branch = window.mockLocations.filter(
                    (loc) =>
                        inAreaCategory(loc) &&
                        (!State.subcategory || locationInSubcategory(loc, State.category, State.subcategory))
                );
                const priced = branch.filter((loc) => locationOffersService(loc, State.service.name));
                if (priced.length > 0) {
                    State.searchNote = '';
                    return;
                }
                if (branch.length > 0) {
                    State.serviceFallback = 'branch';
                    State.searchNote = SERVICE_FALLBACK_NOTE;
                    return;
                }
                const categoryHits = window.mockLocations.filter(inAreaCategory);
                if (State.subcategory && State.category && categoryHits.length > 0) {
                    State.serviceFallback = 'category';
                    State.searchNote = SERVICE_FALLBACK_NOTE;
                    return;
                }
                State.searchNote = '';
            }

            function locationMatchesArea(loc, areaKey) {
                const selected = resolveMapArea(areaKey);
                if (!selected) return true;
                const address = String(loc?.address || '');
                const named = [];
                const inRadius = [];
                for (const key of AREA_KEYS) {
                    const area = MAPFIX_AREAS[key];
                    if (AREA_ADDRESS_RE[key].test(address)) named.push(key);
                    const lat = Number(loc?.lat);
                    const lng = Number(loc?.lng);
                    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
                    const distance = calculateDistance(area.lat, area.lng, lat, lng);
                    if (distance <= area.radiusKm) inRadius.push({ key, distance });
                }
                inRadius.sort((a, b) => a.distance - b.distance);
                const hits = new Set(named);
                if (inRadius.length) hits.add(inRadius[0].key);
                return hits.has(selected.key);
            }

            function locationMatchesMapFilter(loc) {
                if (State.area && !locationMatchesArea(loc, State.area)) return false;
                if (State.focusPlace) {
                    const focusLat = Number(loc.lat);
                    const focusLng = Number(loc.lng);
                    if (!Number.isFinite(focusLat) || !Number.isFinite(focusLng)) return false;
                    const focusKm = State.radiusKm || 3;
                    if (calculateDistance(State.focusPlace.lat, State.focusPlace.lng, focusLat, focusLng) > focusKm) return false;
                }
                if (State.searchBounds) {
                    const boxLat = Number(loc.lat);
                    const boxLng = Number(loc.lng);
                    const box = State.searchBounds;
                    if (!Number.isFinite(boxLat) || !Number.isFinite(boxLng)) return false;
                    if (boxLat < box.south || boxLat > box.north || boxLng < box.west || boxLng > box.east) return false;
                }
                if (State.locationSearchQuery && !locationMatchesSearch(loc)) return false;
                if (locationIsDiscreet(loc)) {
                    const searchingDiscreet = Boolean(State.locationSearchQuery) &&
                        searchQueryLooksForDiscreet(State.locationSearchQuery);
                    const unfiltered = !State.category && !State.subcategory && !State.service && !State.locationSearchQuery;
                    const onMassage = State.category === 'beauty' && State.subcategory === 'massage' && !State.service;
                    const onOwnService = Boolean(State.service) && catalogItemIsDiscreet({ name: State.service });
                    if (!searchingDiscreet && !unfiltered && !onMassage && !onOwnService) return false;
                }
                if (State.category && loc.cat !== State.category) return false;
                if (
                    State.serviceFallback !== 'category' &&
                    State.subcategory &&
                    !locationInSubcategory(loc, State.category, State.subcategory)
                ) {
                    return false;
                }
                if (State.service && !locationMatchesSelectedService(loc)) return false;
                if (State.onlyOpen && loc.openStatus !== 'open') return false;
                if (State.onlyPhone && !String(loc.phone || '').trim()) return false;
                if (State.onlyPrice && !Object.keys(loc.prices || {}).length) return false;
                if (State.onlyRated && !(Number(loc.reviewsCount) > 0)) return false;
                if (State.nearMe && State.geoReady) {
                    const lat = Number(loc.lat);
                    const lng = Number(loc.lng);
                    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
                    if (calculateDistance(State.userCoords.lat, State.userCoords.lng, lat, lng) > NEAR_ME_RADIUS_KM) {
                        return false;
                    }
                }
                if (State.radiusKm) {
                    const lat = Number(loc.lat);
                    const lng = Number(loc.lng);
                    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
                    const center = State.geoReady
                        ? State.userCoords
                        : { lat: map.getCenter().lat, lng: map.getCenter().lng };
                    if (calculateDistance(center.lat, center.lng, lat, lng) > State.radiusKm) return false;
                }
                return true;
            }

            function renderCatalogNav() {
                renderCategoryStrip();

                catalogNav.innerHTML = '';
                catalogNav.style.display = 'flex';
                sidebarContent.style.display = 'none';
                sortPanelWrap.style.display = 'none';

                if (State.locationSearchQuery) {
                    navBackBtn.style.display = 'flex';
                    updateNavBackButton();
                    navTitle.textContent = `Результати: ${State.locationSearchQuery}`;
                    catalogNav.style.display = 'none';
                    sidebarContent.style.display = 'flex';
                    renderLocationSearchResults();
                    renderAiSuggestionsInto(sidebarContent);
                    syncMapMarkers();
                    return;
                }

                if (State.service) {
                    navBackBtn.style.display = 'flex';
                    updateNavBackButton();
                    navTitle.textContent = State.service.name;
                    catalogNav.style.display = 'none';
                    sidebarContent.style.display = 'flex';
                    sortPanelWrap.style.display = 'flex';
                    sortPanelWrap.style.flexDirection = 'column';
                    sortPanelWrap.style.gap = '10px';
                    renderLocationList();
                    renderAiSuggestionsInto(sidebarContent);
                    syncMapMarkers();
                    return;
                }

                if (!State.category) {
                    navBackBtn.style.display = 'none';
                    updateNavBackButton();
                    navTitle.textContent = 'Майстри та ремонт' + cityScopeTitle();
                    const dirLinks = Object.entries(window.masterCatalog || {})
                        .map(([key, cat]) => `<li><a href="${categoryHref(key)}">${escapeHtml(categoryLabel(cat.name))}</a></li>`)
                        .join('');
                    const intentLinks = [
                        ['/kyiv/home/plumber', 'Сантехнік'],
                        ['/kyiv/home/electrician', 'Електрик'],
                        ['/kyiv/home/handyman', 'Майстер на годину'],
                        ['/kyiv/auto/tyres', 'Шиномонтаж'],
                        ['/kyiv/borshchahivka/home', 'Борщагівка'],
                        ['/kyiv/sviatoshyn', 'Святошин'],
                        ['/kyiv/kotsiubynske', 'Коцюбинське'],
                    ].map(([href, label]) => `<li><a href="${href}">${label}</a></li>`).join('');
                    catalogNav.innerHTML = `
                        <button type="button" class="masters-home-cta" id="homeAddBusinessCta" onclick="window.startAddBusinessFlow && window.startAddBusinessFlow()">
                            <strong>Додати свій бізнес безкоштовно</strong>
                            <span>Без комісій${areaPlaceName() ? ' · ' + areaPlaceName() : ''}. Якщо заклад уже на карті — введіть телефон на картці.</span>
                        </button>
                        <ul class="seo-dir">${intentLinks}${dirLinks}</ul>`;
                    catalogNav.querySelectorAll('.seo-dir a').forEach((a) => {
                        a.addEventListener('click', (e) => {
                            const href = a.getAttribute('href') || '';
                            const catKey = href.split('/').filter(Boolean).pop();
                            if (catKey && window.masterCatalog[catKey]) {
                                e.preventDefault();
                                handleL1Click(catKey);
                            }
                        });
                    });
                    renderAiSuggestionsInto(catalogNav);
                    syncMapMarkers();
                    return;
                }

                navBackBtn.style.display = 'flex';
                updateNavBackButton();
                const catData = window.masterCatalog[State.category];

                function prependSelectionNotes() {
                    const note = disclaimerText(State.category);
                    if (note) {
                        const p = document.createElement('p');
                        p.className = 'service-disclaimer';
                        p.textContent = note;
                        catalogNav.appendChild(p);
                    }
                    const count = (window.mockLocations || []).filter((loc) => locationMatchesMapFilter(loc)).length;
                    if (count === 0) {
                        const empty = document.createElement('p');
                        empty.className = 'catalog-empty-note';
                        empty.textContent = 'Поки немає фахівців у цій категорії. Якщо це ваша послуга, додайте картку безкоштовно.';
                        catalogNav.appendChild(empty);
                    }
                }

                if (!State.subcategory) {
                    navTitle.textContent = categoryLabel(catData.name) + cityScopeTitle();
                    prependSelectionNotes();
                    const subs = sortByClicksThenName(
                        Object.entries(catData.subcats || {}).filter(
                            ([subKey, subData]) => !catalogSubIsDiscreet(subData, State.category, subKey)
                        ),
                        ([subKey]) => subClickKey(State.category, subKey),
                        ([, subData]) => subData?.name || ''
                    );
                    if (subs.length === 0) {
                        catalogNav.innerHTML = '<p class="nav-hint">Немає підкатегорій</p>';
                    } else {
                        subs.forEach(([subKey, subData]) => {
                            const itemCount = (subData.items || []).length;
                            catalogNav.appendChild(
                                createNavItem(
                                    subData.name,
                                    `${itemCount} послуг`,
                                    () => handleL2Click(subKey)
                                )
                            );
                        });
                    }
                    renderAiSuggestionsInto(catalogNav);
                    pulseSheetContent();
                    syncMapMarkers();
                    return;
                }

                const subData = catData.subcats[State.subcategory];
                navTitle.textContent = subData.name;
                prependSelectionNotes();
                const items = sortByClicksThenName(
                    (subData.items || []).filter((srv) => !catalogItemIsDiscreet(srv)),
                    (srv) => svcClickKey(State.category, State.subcategory, srv.name),
                    (srv) => srv?.name || ''
                );
                if (items.length === 0) {
                    catalogNav.innerHTML = '<p class="nav-hint">Немає послуг у цій підкатегорії</p>';
                } else {
                    items.forEach((srv) => {
                        const providersCount = window.mockLocations.filter(
                            (loc) =>
                                loc.cat === State.category &&
                                locationInSubcategory(loc, State.category, State.subcategory)
                        ).length;
                        const withExactPrice = window.mockLocations.filter(
                            (loc) =>
                                loc.cat === State.category &&
                                locationOffersService(loc, srv.name)
                        ).length;
                        const el = document.createElement('div');
                        el.className = 'nav-item';
                        const metaBits = [`${providersCount} місць`];
                        if (withExactPrice) metaBits.push(`${withExactPrice} з ціною`);
                        if (srv.price) metaBits.push(formatDisplayPrice(srv.price) || `від ${srv.price}`);
                        el.innerHTML = `
                            <div>
                                <div>${srv.name}</div>
                                <div class="nav-item-meta">${metaBits.join(' · ')}</div>
                            </div>
                            <span class="nav-item-arrow"><i class="fa-solid fa-chevron-right"></i></span>`;
                        el.addEventListener('click', () => handleL3Click(srv));
                        catalogNav.appendChild(el);
                    });
                }
                renderAiSuggestionsInto(catalogNav);
                pulseSheetContent();
                syncMapMarkers();
            }

            function handleNavBack() {
                seoListingTouched = true;
                if (isMobileLayout() && history.state && history.state.mfDepth > 0) {
                    history.back();
                    return;
                }
                if (State.locationSearchQuery) {
                    State.locationSearchQuery = '';
                    searchInput.value = '';
                    State.aiSuggestions = [];
                } else if (State.service) {
                    State.service = null;
                } else if (State.subcategory) {
                    State.subcategory = null;
                } else if (State.category) {
                    State.category = null;
                    State.aiSuggestions = [];
                    collapseBottomSheet();
                }
                closeMasterDetail();
                if (isMobileLayout()) {
                    revealMobileSheet(State.category || State.locationSearchQuery ? 'half' : 'peek');
                    replaceSheetHistory();
                }
                syncUI();
            }

            function highlightSelectedMarker(locId) {
                window.mockLocations.forEach((loc) => {
                    if (!loc.markerInstance) return;
                    if (isMobileLayout() && loc.markerInstance.setIcon) {
                        const showsName = loc.markerInstance._icon && loc.markerInstance._icon.querySelector('.mapfix-marker-name');
                        if (loc.id === locId || showsName) loc.markerInstance.setIcon(buildLocationIcon(loc));
                    }
                    const iconEl = loc.markerInstance._icon;
                    if (!iconEl) return;
                    const inner = iconEl.querySelector('.mapfix-marker-category, .mapfix-marker-price, .mapfix-marker-name');
                    if (inner) inner.classList.toggle('is-selected', loc.id === locId);
                    if (loc.markerInstance.setZIndexOffset) {
                        loc.markerInstance.setZIndexOffset(loc.id === locId ? 1200 : 0);
                    }
                });
            }

            let posterLayoutGen = 0;
            let posterAutoPanGen = 0;
            let suppressMapClose = false;
            let pinLinkBound = false;
            // Десктоп: картку можна перетягнути (posterManualPos) або «пришпилити» зліва в сайдбар (posterDocked).
            let posterManualPos = null;
            let posterDocked = false;

            function posterFloats() {
                return !isMobileLayout() && !posterDocked;
            }

            function resetPosterPlacement() {
                posterManualPos = null;
                posterDocked = false;
                appShell.classList.remove('detail-docked');
            }

            function reducedMotion() {
                return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
            }

            function cardHeadingParts(loc) {
                const rawTitle = String(loc?.title || '').replace(/\s+/g, ' ').trim();
                const provider = String(
                    (typeof getProviderName === 'function' ? getProviderName(loc) : '') || ''
                ).replace(/\s+/g, ' ').trim();
                let heading = rawTitle;
                let subtitle = '';
                const slash = rawTitle.indexOf(' / ');
                if (slash > 0) {
                    const head = rawTitle.slice(0, slash).trim();
                    const tail = rawTitle.slice(slash + 3).trim();
                    if (head) {
                        heading = head;
                        subtitle = tail;
                    }
                }
                if (provider && provider !== rawTitle && provider !== heading && provider !== subtitle) {
                    subtitle = subtitle || provider;
                }
                return { heading: heading || 'Майстер', subtitle };
            }

            function markerScreenPoint(loc) {
                const lat = Number(loc?.lat);
                const lng = Number(loc?.lng);
                if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
                return map.latLngToContainerPoint([lat, lng]);
            }

            function mapHostEl() {
                return document.getElementById('map-container');
            }

            const PIN_THREAD_IDS = ['pinThreadHaloL', 'pinThreadL', 'pinThreadHaloR', 'pinThreadR'];

            function clearPinPaths() {
                PIN_THREAD_IDS.forEach((id) => {
                    document.getElementById(id)?.setAttribute('d', '');
                });
            }

            function hidePinPoster() {
                document.getElementById('pinLinkSvg')?.classList.remove('is-on');
                document.getElementById('pinPoster')?.classList.remove('is-in');
                clearPinPaths();
            }

            function hangThread(x1, y1, x2, y2) {
                const dx = x2 - x1;
                const dy = y2 - y1;
                const dist = Math.hypot(dx, dy) || 1;
                const sideways = Math.abs(dx) > Math.abs(dy);
                const sag = sideways
                    ? Math.min(12, Math.max(6, dist * 0.04))
                    : Math.min(28, Math.max(8, dist * 0.08));
                const outward = (Math.sign(dx) || 1) * Math.min(16, dist * 0.05);
                const cx = (x1 + x2) / 2 + (sideways ? 0 : outward);
                const cy = (y1 + y2) / 2 + sag;
                return `M ${x1.toFixed(1)} ${y1.toFixed(1)} Q ${cx.toFixed(1)} ${cy.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`;
            }

            function setThreads(dLeft, dRight) {
                const svg = document.getElementById('pinLinkSvg');
                if (!svg || !dLeft || !dRight) {
                    hidePinPoster();
                    return;
                }
                const paint = (haloId, pathId, d) => {
                    document.getElementById(haloId)?.setAttribute('d', d);
                    document.getElementById(pathId)?.setAttribute('d', d);
                };
                paint('pinThreadHaloL', 'pinThreadL', dLeft);
                paint('pinThreadHaloR', 'pinThreadR', dRight);
                svg.classList.add('is-on');
            }

            function placePin(x, y) {
                const pin = document.getElementById('pinPoster');
                if (!pin) return;
                pin.style.left = x + 'px';
                pin.style.top = y + 'px';
                pin.classList.add('is-in');
            }

            function mobileSheetVisualTop(sheet) {
                const rect = sheet.getBoundingClientRect();
                let top = rect.top;
                const transform = window.getComputedStyle(sheet).transform;
                if (transform && transform !== 'none' && typeof DOMMatrix !== 'undefined') {
                    const parent = sheet.offsetParent || sheet.parentElement;
                    if (parent) {
                        const ty = new DOMMatrix(transform).m42;
                        const visual = parent.getBoundingClientRect().top + sheet.offsetTop + ty;
                        if (Number.isFinite(visual) && Math.abs(visual - rect.top) > 12) top = visual;
                    }
                }
                return top;
            }

            function markerNeedsPan(loc) {
                const pt = markerScreenPoint(loc);
                if (!pt) return false;
                const mapRect = map.getContainer().getBoundingClientRect();
                const x = mapRect.left + pt.x;
                const y = mapRect.top + pt.y;
                const header = document.querySelector('.top-header')?.getBoundingClientRect();
                if (isMobileLayout()) {
                    const sheet = document.getElementById('sidebar');
                    let sheetTop = sheet ? mobileSheetVisualTop(sheet) : mapRect.bottom;
                    if (header && sheetTop < header.bottom - 4) sheetTop = header.bottom;
                    const topLimit = (header ? Math.max(header.bottom, mapRect.top) : mapRect.top) + 36;
                    const bottomLimit = Math.min(mapRect.bottom - 18, sheetTop - 20);
                    if (bottomLimit - topLimit < 48) {
                        return y < mapRect.top + 16 || y > mapRect.bottom - 16 || x < mapRect.left + 24 || x > mapRect.right - 24;
                    }
                    return y < topLimit || y > bottomLimit || x < mapRect.left + 24 || x > mapRect.right - 24;
                }
                const topLimit = (header ? header.bottom : mapRect.top) + 56;
                const cardW = Math.min(360, Math.max(240, mapRect.width - 28));
                const side = Math.min(cardW + 20, mapRect.width * 0.48);
                return y < topLimit || y > mapRect.bottom - 36 || x < mapRect.left + 24 || x > mapRect.right - side;
            }

            function panSelectedIntoView(loc) {
                if (!loc) return;
                const animate = !reducedMotion();
                const pt = markerScreenPoint(loc);
                if (!pt) return;
                if (isMobileLayout()) {
                    const mapRect = map.getContainer().getBoundingClientRect();
                    const header = document.querySelector('.top-header')?.getBoundingClientRect();
                    const sheet = document.getElementById('sidebar');
                    const headerBottom = header ? Math.max(header.bottom, mapRect.top) : mapRect.top;
                    const topLimit = headerBottom + 36;
                    let sheetTop = sheet ? mobileSheetVisualTop(sheet) : mapRect.bottom;
                    if (header && sheetTop < header.bottom - 4) sheetTop = header.bottom;
                    const bottomLimit = Math.min(mapRect.bottom - 16, sheetTop - 28);
                    const band = bottomLimit - topLimit;
                    // Маркер лишається на відкритій мапі під пошуком і над карткою.
                    const targetY = band > 48
                        ? topLimit + band * 0.42
                        : Math.min(mapRect.bottom - 48, headerBottom + 52);
                    const targetX = mapRect.left + mapRect.width / 2;
                    const dx = mapRect.left + pt.x - targetX;
                    const dy = mapRect.top + pt.y - targetY;
                    if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
                    map.panBy([dx, dy], { animate, duration: 0.32 });
                    return;
                }
                const size = map.getSize();
                const cardW = Math.min(360, Math.max(240, size.x - 28));
                const preferLeft = pt.x > size.x * 0.5;
                const header = document.querySelector('.top-header')?.getBoundingClientRect();
                const topPad = (header ? Math.min(header.height, 88) : 72) + 64;
                const sidePad = cardW + 88;
                map.panInside([Number(loc.lat), Number(loc.lng)], {
                    paddingTopLeft: L.point(preferLeft ? sidePad : 48, topPad),
                    paddingBottomRight: L.point(preferLeft ? 40 : sidePad, 72),
                    animate,
                    duration: 0.32,
                });
            }

            function positionDesktopPoster(pinX, pinY) {
                const detail = document.getElementById('sidebar-detail-view');
                const hostRect = mapHostEl().getBoundingClientRect();
                const mapRect = map.getContainer().getBoundingClientRect();
                const headerRect = document.querySelector('.top-header')?.getBoundingClientRect();
                const cardW = Math.min(360, Math.max(240, mapRect.width - 28));
                const maxH = Math.min(window.innerHeight * 0.68, 620);
                detail.style.width = cardW + 'px';
                detail.style.maxHeight = maxH + 'px';
                const pinVx = hostRect.left + pinX;
                const pinVy = hostRect.top + pinY;
                const minTop = Math.max(mapRect.top + 8, headerRect ? headerRect.bottom + 8 : mapRect.top + 8);
                const maxBottom = mapRect.bottom - 10;
                const minLeft = mapRect.left + 10;
                const maxRight = mapRect.right - 10;
                const h = Math.min(detail.scrollHeight || 280, maxH);
                const sideGap = 72;
                const drop = 78;
                const placeLeft = pinVx > (minLeft + maxRight) / 2;
                const manual = posterManualPos;
                let left = manual ? manual.left : (placeLeft ? pinVx - sideGap - cardW : pinVx + sideGap);
                let top = manual ? manual.top : pinVy + drop;
                left = Math.max(minLeft, Math.min(left, maxRight - cardW));
                const minVisible = 200;
                if (manual) {
                    // Перетягнута картка: лишається в межах карти, низ не ховається за край вікна.
                    top = Math.min(top, maxBottom - Math.min(h, minVisible));
                } else if (top + minVisible > maxBottom) {
                    top = Math.max(minTop, maxBottom - Math.min(h, maxH));
                }
                if (top < minTop) top = minTop;
                if (manual) {
                    manual.left = left;
                    manual.top = top;
                }
                // Картка завжди влазить у вікно: решта контенту прокручується всередині.
                detail.style.maxHeight = Math.round(Math.max(160, Math.min(maxH, maxBottom - top))) + 'px';
                detail.style.left = Math.round(left) + 'px';
                detail.style.top = Math.round(top) + 'px';
                detail.classList.toggle('poster-above', top + 8 < pinVy);

                let cardRect = detail.getBoundingClientRect();
                const coversPin =
                    pinVx >= cardRect.left - 4 &&
                    pinVx <= cardRect.right + 4 &&
                    pinVy >= cardRect.top - 4 &&
                    pinVy <= cardRect.bottom + 4;
                if (coversPin && !manual) {
                    left = placeLeft
                        ? Math.max(minLeft, pinVx - sideGap - cardW)
                        : Math.min(maxRight - cardW, pinVx + sideGap);
                    detail.style.left = Math.round(left) + 'px';
                    cardRect = detail.getBoundingClientRect();
                }

                const inset = 18;
                const yTop = cardRect.top - hostRect.top;
                return {
                    left: { x: cardRect.left + inset - hostRect.left, y: yTop },
                    right: { x: cardRect.right - inset - hostRect.left, y: yTop },
                };
            }

            function positionPinLink() {
                const loc = State.selectedLocation;
                const detail = document.getElementById('sidebar-detail-view');
                if (!loc || (State.detailMode !== 'preview' && State.detailMode !== 'dive') || detail?.classList.contains('is-folding')) {
                    return;
                }
                const pt = markerScreenPoint(loc);
                const host = mapHostEl();
                if (!pt || !host) {
                    hidePinPoster();
                    return;
                }
                const mapRect = map.getContainer().getBoundingClientRect();
                const hostRect = host.getBoundingClientRect();
                const x = mapRect.left - hostRect.left + pt.x;
                const y = mapRect.top - hostRect.top + pt.y;
                placePin(x, y);
                const iconEl = loc.markerInstance && loc.markerInstance._icon;
                const inner = iconEl && iconEl.querySelector('.mapfix-marker-category, .mapfix-marker-price, .mapfix-marker-name');
                if (inner) inner.classList.add('is-selected');
                if (isMobileLayout()) {
                    appShell.classList.remove('poster-anchored');
                    if (detail) {
                        detail.style.left = '';
                        detail.style.top = '';
                        detail.style.width = '';
                        detail.style.maxHeight = '';
                    }
                    const sheetEl = document.getElementById('sidebar');
                    if (!sheetEl) return;
                    const sheet = sheetEl.getBoundingClientRect();
                    const header = document.querySelector('.top-header')?.getBoundingClientRect();
                    const dock = document.querySelector('.ux-dock')?.getBoundingClientRect();
                    const chromeBottom = Math.max(
                        header?.bottom || 0,
                        dock && dock.height ? dock.bottom : 0
                    );
                    let edgeTop = mobileSheetVisualTop(sheetEl);
                    // Край шторки, який заліз під пошук, не є видимим верхом картки.
                    // Нитки йдуть донизу, до країв картки, і не чіпляються до пошуку.
                    if (chromeBottom && edgeTop < chromeBottom - 4 && sheet.bottom > chromeBottom + 24) {
                        edgeTop = Math.max(edgeTop, chromeBottom);
                    }
                    const endY = edgeTop - hostRect.top + 1;
                    const inset = 18;
                    const leftX = sheet.left + inset - hostRect.left;
                    const rightX = sheet.right - inset - hostRect.left;
                    setThreads(hangThread(x, y, leftX, endY), hangThread(x, y, rightX, endY));
                    return;
                }
                if (posterDocked) {
                    // Повна картка зліва: нитки тягнуться від мітки до лівого краю карти (до панелі) на рівні мітки.
                    appShell.classList.remove('poster-anchored');
                    const sideRect = document.getElementById('sidebar')?.getBoundingClientRect();
                    const edgeX = sideRect ? sideRect.right - hostRect.left : 0;
                    const midY = Math.max(110, Math.min(hostRect.height - 60, y));
                    setThreads(hangThread(x, y, edgeX, midY - 22), hangThread(x, y, edgeX, midY + 22));
                    return;
                }
                appShell.classList.add('poster-anchored');
                const corners = positionDesktopPoster(x, y);
                if (!corners) return;
                setThreads(
                    hangThread(x, y, corners.left.x, corners.left.y),
                    hangThread(x, y, corners.right.x, corners.right.y)
                );
            }

            function bindPinLink() {
                if (pinLinkBound) return;
                pinLinkBound = true;
                const refresh = () => {
                    if (State.selectedLocation) positionPinLink();
                };
                map.on('move zoom resize', refresh);
                map.on('dragstart', () => { posterAutoPanGen++; });
                map.on('click', (e) => {
                    if (suppressMapClose || !State.selectedLocation) return;
                    const target = e.originalEvent && e.originalEvent.target;
                    if (target && target.closest && target.closest('.leaflet-marker-icon, .leaflet-marker-shadow, .mapfix-cluster')) return;
                    closeMasterDetail();
                });
                window.addEventListener('resize', () => {
                    if (!State.selectedLocation) return;
                    appShell.classList.toggle('poster-anchored', posterFloats());
                    refresh();
                });
                if (typeof ResizeObserver === 'undefined') return;
                const sidebar = document.getElementById('sidebar');
                const detail = document.getElementById('sidebar-detail-view');
                if (sidebar) {
                    new ResizeObserver(() => {
                        if (State.selectedLocation && isMobileLayout()) positionPinLink();
                    }).observe(sidebar);
                }
                if (detail) {
                    new ResizeObserver(() => {
                        if (State.selectedLocation && !isMobileLayout() && !detail.classList.contains('is-folding')) {
                            positionPinLink();
                        }
                    }).observe(detail);
                }
            }

            function revealMarkerForPoster(loc, done) {
                const icon = loc.markerInstance && loc.markerInstance._icon;
                if ((icon && icon.isConnected) || !loc.markerInstance) {
                    done();
                    return;
                }
                const targetZoom = Math.max(map.getZoom(), 16);
                let finished = false;
                const finish = () => {
                    if (finished) return;
                    finished = true;
                    map.off('moveend', finish);
                    highlightSelectedMarker(loc.id);
                    done();
                };
                map.on('moveend', finish);
                map.setView([Number(loc.lat), Number(loc.lng)], targetZoom, {
                    animate: !reducedMotion(),
                });
                setTimeout(finish, reducedMotion() ? 40 : 900);
            }

            function anchorPosterToMarker(loc, opts = {}) {
                armPoster(loc, {
                    animateCard: Boolean(opts.animateCard),
                    pan: false,
                    watchMs: 1500,
                });
                revealMarkerForPoster(loc, () => {
                    if (State.selectedLocation?.id !== loc.id) return;
                    posterAutoPanGen++;
                    armPoster(loc, { pan: true, watchMs: 800 });
                });
            }

            function armPoster(loc, opts = {}) {
                if (!loc) return;
                bindPinLink();
                const layoutGen = posterLayoutGen;
                const panGen = posterAutoPanGen;
                const detail = document.getElementById('sidebar-detail-view');
                appShell.classList.toggle('poster-anchored', posterFloats());
                if (opts.animateCard && detail && posterFloats()) {
                    const pt = markerScreenPoint(loc);
                    const mapRect = map.getContainer().getBoundingClientRect();
                    const above = Boolean(pt && mapRect.top + pt.y > mapRect.top + mapRect.height * 0.62);
                    detail.classList.toggle('poster-above', above);
                    detail.classList.remove('poster-fresh', 'is-folding');
                    void detail.offsetWidth;
                    detail.classList.add('poster-fresh');
                }
                const watchUntil = performance.now() + (opts.watchMs || 800);
                const tick = (now) => {
                    if (layoutGen !== posterLayoutGen || State.selectedLocation?.id !== loc.id) return;
                    positionPinLink();
                    if (now < watchUntil) requestAnimationFrame(tick);
                };
                requestAnimationFrame(tick);
                if (!opts.pan) return;
                const pan = (force) => {
                    if (layoutGen !== posterLayoutGen || panGen !== posterAutoPanGen) return;
                    if (State.selectedLocation?.id !== loc.id) return;
                    if (!force && !markerNeedsPan(loc)) {
                        positionPinLink();
                        return;
                    }
                    try { map.invalidateSize({ pan: false, animate: false }); } catch (_) {}
                    panSelectedIntoView(loc);
                    positionPinLink();
                };
                requestAnimationFrame(() => pan(true));
                setTimeout(() => pan(false), 430);
            }

            function clearPosterChrome() {
                const detail = document.getElementById('sidebar-detail-view');
                appShell.classList.remove('poster-anchored');
                if (!detail) return;
                detail.classList.remove('poster-fresh', 'is-folding', 'poster-above');
                detail.style.left = '';
                detail.style.top = '';
                detail.style.width = '';
                detail.style.maxHeight = '';
            }

            function renderLocationHero(loc) {
                const heroBox = document.getElementById('detailHeroContent');
                if (!heroBox) return;
                heroBox.innerHTML = '';
                heroBox.hidden = true;
            }

            function locationAvatarHtml(loc) {
                const photos = Array.isArray(loc.photos) ? loc.photos.filter((p) => p && p.url) : [];
                const iconClass = categoryIconClass(loc.cat);
                if (photos[0]?.url) {
                    return `<img src="${escapeHtml(photos[0].url)}" alt="">`;
                }
                return `<i class="fa-solid ${iconClass}" aria-hidden="true"></i>`;
            }

            const locationDetailLoads = new Map();

            function applyLocationDetail(loc, detail) {
                if (!detail || String(detail.id) !== String(loc.id)) return false;
                loc.reviews = Array.isArray(detail.reviews) ? detail.reviews : [];
                if (typeof detail.workingHours === 'string') loc.workingHours = detail.workingHours;
                if (detail.schedule && typeof detail.schedule === 'object') loc.schedule = detail.schedule;
                if (Array.isArray(detail.photos)) loc.photos = detail.photos;
                if (typeof detail.text === 'string') loc.text = detail.text;
                if (detail.reviewsCount != null) loc.reviewsCount = Number(detail.reviewsCount) || 0;
                if (detail.rating != null && Number.isFinite(Number(detail.rating))) loc.rating = Number(detail.rating);
                if (detail.telegramUsername) loc.telegramUsername = detail.telegramUsername;
                if (detail.importMeta && typeof detail.importMeta === 'object') loc.importMeta = detail.importMeta;
                if (detail.claimInvite) loc.claimInvite = detail.claimInvite;
                loc.detailLoaded = true;
                return true;
            }

            function queueLocationDetail(loc, opts) {
                if (!loc || loc.detailLoaded || opts.detailRefresh) return;
                const locId = loc.id;
                const seq = loc.detailSeq || 0;
                const gen = posterLayoutGen;
                let task = locationDetailLoads.get(locId);
                if (!task) {
                    task = fetch('/api/locations/' + encodeURIComponent(locId), { credentials: 'same-origin' })
                        .then(async (res) => {
                            if (!res.ok) return null;
                            const data = await res.json().catch(() => null);
                            return data && data.location ? data.location : null;
                        })
                        .catch(() => null)
                        .finally(() => locationDetailLoads.delete(locId));
                    locationDetailLoads.set(locId, task);
                }
                task.then((detail) => {
                    if (!detail || (loc.detailSeq || 0) !== seq) return;
                    if (!applyLocationDetail(loc, detail)) return;
                    if (gen !== posterLayoutGen) return;
                    if (State.selectedLocation?.id !== locId) return;
                    window.openMasterDetail(locId, Object.assign({}, opts, {
                        detailRefresh: true,
                        forceMode: true,
                        keepServerSeo: true,
                    }));
                });
            }

            function restoreDetailDraft(draft) {
                if (!draft) return;
                const review = document.getElementById('reviewTextarea');
                if (review && draft.review) review.value = draft.review;
                const claim = document.getElementById('claimPhoneInput');
                if (claim && draft.claim) claim.value = draft.claim;
                if (!draft.stars) return;
                State.formRatingScore = draft.stars;
                document.querySelectorAll('#formStarsContainer span').forEach((star) => {
                    const score = parseInt(star.getAttribute('data-score'), 10);
                    star.classList.toggle('active', score <= draft.stars);
                });
            }

            // Десктоп: назва в плаваючій картці відкриває повну картку в лівій панелі.
            function decorateDockName() {
                const nameEl = document.querySelector('#detailHeaderContent [data-dock-name]');
                if (!nameEl) return;
                const canDock = !isMobileLayout() && !posterDocked;
                nameEl.classList.toggle('is-dockable', canDock);
                if (canDock) {
                    nameEl.setAttribute('role', 'button');
                    nameEl.setAttribute('tabindex', '0');
                    nameEl.setAttribute('aria-label', 'Відкрити всю інформацію зліва: ' + (nameEl.textContent || '').trim());
                    nameEl.setAttribute('title', 'Відкрити всю інформацію зліва');
                } else {
                    nameEl.removeAttribute('role');
                    nameEl.removeAttribute('tabindex');
                    nameEl.removeAttribute('aria-label');
                    nameEl.setAttribute('title', (nameEl.textContent || '').trim());
                }
            }

            window.dockSelectedDetail = function () {
                if (isMobileLayout() || posterDocked || !State.selectedLocation) return;
                if (State.detailMode !== 'dive') return;
                posterDocked = true;
                posterLayoutGen++;
                clearPosterChrome();
                appShell.classList.add('detail-docked');
                decorateDockName();
                const body = document.getElementById('detailBodyContent');
                if (body) body.scrollTop = 0;
                positionPinLink();
                document.querySelector('#detailHeaderContent .back-btn')?.focus({ preventScroll: true });
            };

            (function bindDesktopPosterDrag() {
                const detail = document.getElementById('sidebar-detail-view');
                if (!detail) return;
                const NO_DRAG = 'a, button, input, textarea, select, label, [contenteditable], .map-preview-claimbox, #previewClaimSlot';
                const THRESHOLD = 4;
                let drag = null;
                let suppressClick = false;
                const canDrag = () => posterFloats()
                    && appShell.classList.contains('poster-anchored')
                    && State.selectedLocation
                    && State.detailMode === 'dive'
                    && !detail.classList.contains('is-folding');
                detail.addEventListener('pointerdown', (e) => {
                    if (e.pointerType !== 'mouse' && e.pointerType !== 'pen') return;
                    if (e.button !== 0 || !canDrag()) return;
                    if (!e.target.closest('#detailHeaderContent')) return;
                    if (e.target.closest(NO_DRAG)) return;
                    const rect = detail.getBoundingClientRect();
                    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, left: rect.left, top: rect.top, moved: false };
                });
                // Фото-аватар у шапці не має перехоплювати жест як нативне перетягування картинки.
                detail.addEventListener('dragstart', (e) => {
                    if (posterFloats() && e.target.closest && e.target.closest('#detailHeaderContent')) e.preventDefault();
                });
                detail.addEventListener('pointermove', (e) => {
                    if (!drag || e.pointerId !== drag.id) return;
                    const dx = e.clientX - drag.x;
                    const dy = e.clientY - drag.y;
                    if (!drag.moved) {
                        if (Math.abs(dx) < THRESHOLD && Math.abs(dy) < THRESHOLD) return;
                        drag.moved = true;
                        detail.classList.remove('poster-fresh');
                        detail.classList.add('is-dragging');
                        try { detail.setPointerCapture(e.pointerId); } catch (_) {}
                    }
                    e.preventDefault();
                    posterManualPos = { left: drag.left + dx, top: drag.top + dy };
                    posterAutoPanGen++;
                    positionPinLink();
                });
                const end = (e) => {
                    if (!drag || (e && e.pointerId !== drag.id)) return;
                    if (drag.moved) {
                        suppressClick = true;
                        setTimeout(() => { suppressClick = false; }, 0);
                    }
                    detail.classList.remove('is-dragging');
                    try { detail.releasePointerCapture(drag.id); } catch (_) {}
                    drag = null;
                };
                detail.addEventListener('pointerup', end);
                detail.addEventListener('pointercancel', end);
                detail.addEventListener('lostpointercapture', end);
                detail.addEventListener('click', (e) => {
                    if (suppressClick) {
                        suppressClick = false;
                        e.preventDefault();
                        e.stopPropagation();
                        return;
                    }
                    const nameEl = e.target.closest('[data-dock-name].is-dockable');
                    if (nameEl) {
                        e.stopPropagation();
                        window.dockSelectedDetail();
                    }
                }, true);
                detail.addEventListener('keydown', (e) => {
                    if (e.key !== 'Enter' && e.key !== ' ') return;
                    const nameEl = e.target.closest && e.target.closest('[data-dock-name].is-dockable');
                    if (!nameEl) return;
                    e.preventDefault();
                    window.dockSelectedDetail();
                });
            })();

            // Тап по маркеру / картці одразу відкриває профіль локації
            window.openMasterDetail = function(locId, opts = {}) {
                const loc = window.mockLocations.find(l => l.id === locId);
                if (!loc) return;
                if (State.masterShareLocationId && State.masterShareLocationId !== locId) {
                    State.masterShareLocationId = null;
                }
                const detailDraft = opts.detailRefresh
                    ? {
                        review: document.getElementById('reviewTextarea')?.value || '',
                        claim: document.getElementById('claimPhoneInput')?.value || '',
                        stars: State.formRatingScore,
                    }
                    : null;
                if (!opts.detailRefresh) posterLayoutGen++;

                const sameSelected = State.selectedLocation?.id === locId;
                if (!opts.detailRefresh && !sameSelected) resetPosterPlacement();
                // Mobile skips the compact preview: a pin or list tap opens the full card.
                const mode = (opts.mode === 'preview' && isMobileLayout())
                    ? 'dive'
                    : (opts.mode || 'dive');
                if (!opts.forceMode && sameSelected && State.detailMode === 'dive' && opts.fromMarker) {
                    window.MapfixAnalytics?.rememberRecent?.({ id: loc.id, title: loc.title });
                    enterDetailDive();
                    highlightSelectedMarker(locId);
                    armPoster(loc, { pan: true, watchMs: 700 });
                    queueLocationDetail(loc, opts);
                    return;
                }

                if (!opts.detailRefresh) {
                    fetch('/api/locations/' + encodeURIComponent(locId) + '/view', {
                        method: 'POST',
                        credentials: 'same-origin',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify(analyticsBody()),
                    }).then(async (r) => {
                        if (!r.ok) return;
                        const j = await r.json().catch(() => ({}));
                        if (typeof j.views === 'number') loc.views = j.views;
                    }).catch(() => {});
                }

                State.selectedLocation = loc;
                State.detailMode = mode;
                if (!opts.detailRefresh) {
                    window.MapfixAnalytics?.rememberRecent?.({ id: loc.id, title: loc.title });
                    renderRecentViewed();
                    State.formRatingScore = 5;
                }

                const catName = categoryLabel(
                    window.masterCatalog?.[loc.cat]?.name || loc.cat || ''
                );
                const canOfferClaim = !loc.providerId;

                renderLocationHero(loc);

                const { heading: cardHeading, subtitle: cardSubtitle } = cardHeadingParts(loc);
                const cardSubtitleHtml = cardSubtitle
                    ? `<span class="profile-subtitle">${escapeHtml(cardSubtitle)}</span>`
                    : '';
                const tgUser = getTelegramUsername(loc);
                const chatHref = getChatHref(loc);
                const specialty = State.service?.name || catName;
                const ratingRowHtml = cardRatingRowHtml(loc);
                const ownerPillHtml = loc.providerId
                    ? '<span class="profile-owner-pill">Картку веде майстер</span>'
                    : '';
                const directCallCopy = 'Дзвінок напряму майстру, MapFix комісію не бере';
                const staleReported = stalePhoneReported(loc.id);
                const phoneHref = loc.phone ? `tel:${escapeHtml(loc.phone)}` : '';
                const hasCoords = Number.isFinite(Number(loc.lat)) && Number.isFinite(Number(loc.lng));
                const hasAddress = Boolean(String(loc.address || '').trim());
                const locIdAttr = escapeHtml(loc.id);
                const isFav = State.favoriteIds.has(loc.id);
                const previewFavBtn = `<button type="button" class="btn-fav-header${isFav ? ' active' : ''}" data-fav-for="${locIdAttr}" data-fav-compact="1" aria-pressed="${isFav ? 'true' : 'false'}" aria-label="${isFav ? 'Прибрати з обраного' : 'Зберегти в обране'}" onclick="event.stopPropagation(); toggleFavorite('${locIdAttr}')" style="width:36px;height:36px;min-height:36px;padding:0;flex:0 0 36px;line-height:1;align-self:flex-start">${isFav ? '★' : '☆'}</button>`;
                const disabledQuick = (icon, label) =>
                    `<button type="button" class="profile-quick-btn" aria-disabled="true" disabled><i class="fa-solid ${icon}"></i> ${label}</button>`;

                const callBtn = phoneHref
                    ? `<a href="${phoneHref}" class="profile-quick-btn" title="Подзвонити" aria-label="Подзвонити" onclick="event.stopPropagation(); trackLocationClick('${locIdAttr}','call')"><i class="fa-solid fa-phone"></i> Подзвонити</a>`
                    : disabledQuick('fa-phone', 'Подзвонити');
                const chatBtn = chatHref
                    ? `<a href="${escapeHtml(chatHref)}" target="_blank" rel="noopener" class="profile-quick-btn" title="Написати" aria-label="Написати" onclick="event.stopPropagation(); trackLocationClick('${locIdAttr}','chat')"><i class="fa-solid fa-comment"></i> Написати</a>`
                    : disabledQuick('fa-comment', 'Написати');
                const orderBtn = `<button type="button" class="profile-quick-btn" title="Замовити" aria-label="Замовити" onclick="event.stopPropagation(); orderSelectedService('${locIdAttr}')"><i class="fa-solid fa-clipboard-check"></i> Замовити</button>`;
                const routeBtn = hasCoords || hasAddress
                    ? `<button type="button" class="profile-quick-btn" title="Маршрут" aria-label="Маршрут" onclick="event.stopPropagation(); openGoogleMapsDirections('${locIdAttr}')"><i class="fa-solid fa-route"></i> Маршрут</button>`
                    : disabledQuick('fa-route', 'Маршрут');
                const shareBtn = `<button type="button" class="profile-quick-btn" title="Поділитись" aria-label="Поділитись" onclick="event.stopPropagation(); shareLocation('${locIdAttr}')"><i class="fa-solid fa-share-nodes"></i> Поділитись</button><button type="button" class="profile-quick-btn" title="QR-код" aria-label="QR-код" onclick="event.stopPropagation(); showLocationQr('${locIdAttr}')"><i class="fa-solid fa-qrcode"></i> QR</button>`;
                const quickActionsHtml = `<div class="profile-quick-actions">
                        <div class="profile-quick-row row-3">${callBtn}${chatBtn}${orderBtn}</div>
                        <div class="profile-quick-row row-3">${routeBtn}${shareBtn}</div>
                    </div>`;
                const trustPills = [];
                if (loc.openStatus === 'open') trustPills.push('Зараз працює');
                const trustHtml = trustPills.length
                    ? trustPills.map((t) => `<span class="profile-trust-pill">${escapeHtml(t)}</span>`).join('')
                    : '';

                const previewMobile = mode === 'preview' && isMobileLayout();
                let distanceLabel = '';
                if (State.geoReady && hasCoords) {
                    const km = calculateDistance(
                        State.userCoords.lat,
                        State.userCoords.lng,
                        Number(loc.lat),
                        Number(loc.lng)
                    );
                    if (Number.isFinite(km)) {
                        distanceLabel = km < 1
                            ? `${Math.max(50, Math.round(km * 1000 / 50) * 50)} м від вас`
                            : `${km.toFixed(1).replace('.', ',')} км від вас`;
                    }
                }
                const priceValues = Object.values(loc.prices || {})
                    .map((value) => formatDisplayPrice(value))
                    .filter(Boolean);
                const numericPrices = priceValues
                    .map((label) => ({
                        label,
                        amount: parseInt(String(label).replace(/\D/g, ''), 10),
                    }))
                    .filter((row) => Number.isFinite(row.amount) && row.amount > 0)
                    .sort((a, b) => a.amount - b.amount);
                const previewPrice = numericPrices.length
                    ? `від ${numericPrices[0].label.replace(/^від\s*/i, '')}`
                    : (priceValues[0] || '');
                const whereLine = [distanceLabel, hasAddress ? String(loc.address).trim() : '']
                    .filter(Boolean)
                    .join(' · ');

                const headerBox = document.getElementById('detailHeaderContent');
                if (previewMobile) {
                    headerBox.innerHTML = `
                    <div class="map-preview" style="max-width:100%;min-width:0">
                        <div class="map-preview-main">
                            <div class="profile-avatar map-preview-avatar">${locationAvatarHtml(loc)}</div>
                            <div class="map-preview-copy">
                                <button type="button" class="map-preview-namebtn" onclick="event.stopPropagation(); diveIntoSelectedDetail()">
                                    <span class="profile-name">${escapeHtml(cardHeading)}</span>
                                    ${cardSubtitleHtml}
                                    <span class="map-preview-more">Ще раз на назву — більше <i class="fa-solid fa-chevron-right" aria-hidden="true"></i></span>
                                </button>
                                ${specialty ? `<p class="profile-specialty">${escapeHtml(specialty)}</p>` : ''}
                                ${whereLine ? `<p class="map-preview-where">${escapeHtml(whereLine)}</p>` : ''}
                                <div class="map-preview-meta">
                                    ${ratingRowHtml}
                                    ${ownerPillHtml}
                                    ${previewPrice ? `<span class="map-preview-price">${escapeHtml(previewPrice)}</span>` : ''}
                                </div>
                            </div>
                            ${previewFavBtn}
                        </div>
                        <div class="map-preview-actions">
                            ${callBtn.replace('class="profile-quick-btn"', 'class="profile-quick-btn" style="height:52px;min-height:52px"')}
                            ${chatBtn.replace('class="profile-quick-btn"', 'class="profile-quick-btn" style="height:52px;min-height:52px"')}
                        </div>
                        <div class="map-preview-trust">
                            <p class="map-preview-direct">${directCallCopy}</p>
                            <button type="button" class="map-preview-stale" id="stalePhoneBtn"${staleReported ? ' disabled' : ''} onclick="event.stopPropagation(); reportStalePhone('${locIdAttr}')">${staleReported ? 'Дякуємо, ми перевіримо номер' : 'Номер неактуальний'}</button>
                            <p class="map-preview-stale-note" id="stalePhoneNote" hidden></p>
                        </div>
                        ${canOfferClaim ? `<button type="button" class="map-preview-claimline" id="previewClaimLine" onclick="event.stopPropagation(); revealPreviewClaim(event)">Це ваш заклад? Підтвердити номером з картки</button><div id="previewClaimSlot" hidden></div>` : ''}
                        ${serviceDisclaimerHtml(loc.cat)}
                        <p class="detail-preview-hint">Натисніть назву ще раз, щоб відкрити графік, ціни й опис</p>
                    </div>`;
                    renderDetailBody(loc, { claimBannerHtml: '', mode });
                    const detailView = document.getElementById('sidebar-detail-view');
                    detailView.classList.add('show', 'mode-preview');
                    detailView.classList.remove('mode-dive');
                    highlightSelectedMarker(loc.id);
                    if (opts.detailRefresh) {
                        restoreDetailDraft(detailDraft);
                        positionPinLink();
                    } else {
                        enterDetailPreview();
                        anchorPosterToMarker(loc, { animateCard: true });
                        queueLocationDetail(loc, opts);
                        if (!opts.fromHistory) commitSheetNavigation();
                    }
                    syncSheetChrome();
                    return;
                }
                if (!opts.keepServerSeo) seoListingTouched = true;
                headerBox.innerHTML = `
                    <button class="back-btn" onclick="event.stopPropagation(); closeMasterDetail()">⬅️ Назад</button>
                    <div class="profile-identity">
                        <div class="profile-avatar-wrap">
                            <div class="profile-avatar">${locationAvatarHtml(loc)}</div>
                        </div>
                        <div class="profile-copy">
                            <div class="profile-name-row">
                                <h2 class="profile-name" data-dock-name="1" title="${escapeHtml(cardHeading)}">${escapeHtml(cardHeading)}</h2>
                                ${ownerPillHtml}
                            </div>
                            ${cardSubtitle ? `<p class="profile-subtitle">${escapeHtml(cardSubtitle)}</p>` : ''}
                            ${tgUser ? `<p class="profile-handle">@${escapeHtml(tgUser)}</p>` : ''}
                            ${ratingRowHtml}
                            ${trustHtml ? `<div class="profile-rating-row">${trustHtml}</div>` : ''}
                            ${specialty ? `<p class="profile-specialty">${escapeHtml(specialty)}</p>` : ''}
                        </div>
                    </div>
                    ${quickActionsHtml}
                    <p class="profile-direct-call">${directCallCopy}</p>
                    ${serviceDisclaimerHtml(loc.cat)}
                `;

                renderDetailBody(loc, { mode });
                decorateDockName();

                const detailView = document.getElementById('sidebar-detail-view');
                detailView.classList.add('show', 'mode-dive');
                detailView.classList.remove('mode-preview');
                highlightSelectedMarker(loc.id);
                if (opts.detailRefresh) {
                    restoreDetailDraft(detailDraft);
                    positionPinLink();
                } else {
                    enterDetailDive();
                    anchorPosterToMarker(loc, { animateCard: true });
                    refreshClaimButton(loc);
                    applyPageSeoFromState();
                    queueLocationDetail(loc, opts);
                    if (!opts.fromHistory) commitSheetNavigation();
                }
                syncSheetChrome();
            };

            function claimBannerHtmlFor(loc, opts = {}) {
                if (!loc || loc.providerId) return '';
                const locHasClaimPhone = String(loc.phone || '').replace(/\D/g, '').length >= 10;
                const locIdEsc = escapeHtml(loc.id);
                const preview = Boolean(opts.preview);
                const wrapClass = preview ? 'map-preview-claimbox' : 'claim-owner-banner';
                const wrapStyle = preview
                    ? ' style="display:flex;flex-direction:column;gap:6px;padding:10px 12px;border-radius:10px;border:1.5px solid var(--ink);background:var(--primary-light);margin:0;max-width:100%;min-width:0;box-sizing:border-box"'
                    : '';
                const titleStyle = preview ? ' style="font-size:14px;font-weight:800;line-height:1.3"' : '';
                const textStyle = preview
                    ? ' style="margin:0;font-size:12px;font-weight:600;line-height:1.4;color:var(--muted)"'
                    : '';
                const intro = locHasClaimPhone
                    ? 'Введіть телефон з картки. Сам збіг номера картку не передає. Підтвердження: код у Telegram або дзвінок на номер з картки.'
                    : 'У точки немає телефону для підтвердження. Напишіть нам через «Повідомити про помилку» — призначимо вручну.';
                const otpBox = `<div class="claim-otp-box" hidden>
                        <p class="claim-otp-hint"></p>
                        <input type="text" class="claim-otp-input" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="Код з Telegram">
                        <button type="button" class="action-btn btn-claim claim-otp-btn" data-claim-otp="${locIdEsc}">Підтвердити код</button>
                    </div>`;
                const controls = locHasClaimPhone
                    ? `<form class="claim-phone-form" id="claimByPhoneForm" onsubmit="event.preventDefault(); event.stopPropagation(); submitClaimByPhone(event, '${locIdEsc}')">
                        <input type="tel" id="claimPhoneInput" inputmode="tel" autocomplete="tel" placeholder="+380XXXXXXXXX" required>
                        <p class="claim-phone-error" id="claimPhoneError" hidden></p>
                        <button type="submit" class="action-btn btn-claim" id="claimLocBtn">Забрати заклад</button>
                        ${otpBox}
                        <p class="claim-phone-login">Уже є акаунт? <a href="${escapeHtml(claimLoginUrl(loc.id))}">Увійти</a></p>
                       </form>`
                    : `<button type="button" class="action-btn btn-claim" id="claimLocBtn" onclick="event.stopPropagation(); submitClaimByPhone(event, '${locIdEsc}')">Повідомити, що це мій заклад</button>`;
                return `<div class="${wrapClass}" id="claimOwnerBanner"${wrapStyle} onclick="event.stopPropagation()">
                    <strong${titleStyle}>Це ваш заклад?</strong>
                    <p${textStyle}>${intro}</p>
                    ${controls}
                </div>`;
            }

            window.revealPreviewClaim = function (event) {
                if (event) {
                    event.preventDefault?.();
                    event.stopPropagation?.();
                }
                const loc = State.selectedLocation;
                const slot = document.getElementById('previewClaimSlot');
                if (!loc || !slot || slot.dataset.open === '1') return;
                const html = claimBannerHtmlFor(loc, { preview: true });
                if (!html) return;
                slot.innerHTML = html;
                slot.hidden = false;
                slot.dataset.open = '1';
                const line = document.getElementById('previewClaimLine');
                if (line) {
                    line.hidden = true;
                    line.style.display = 'none';
                }
                const focusEl = document.getElementById('claimPhoneInput') || document.getElementById('claimLocBtn');
                try { focusEl?.focus({ preventScroll: true }); } catch (_) { focusEl?.focus(); }
                scrollClaimFormIntoView();
                setTimeout(() => {
                    map.invalidateSize();
                    scrollClaimFormIntoView();
                    positionPinLink();
                }, 40);
            };

            function scrollClaimFormIntoView() {
                const slot = document.getElementById('previewClaimSlot');
                if (!slot) return;
                let scroller = slot.parentElement;
                while (scroller && scroller !== document.body) {
                    if (scroller.scrollHeight > scroller.clientHeight + 4) break;
                    scroller = scroller.parentElement;
                }
                if (!scroller || scroller === document.body) {
                    try { slot.scrollIntoView({ block: 'end', inline: 'nearest' }); } catch (_) {}
                    return;
                }
                const slotRect = slot.getBoundingClientRect();
                const box = scroller.getBoundingClientRect();
                const field = document.getElementById('claimPhoneInput') || document.getElementById('claimLocBtn');
                const fits = slotRect.height <= box.height;
                const focusRect = !fits && field ? field.getBoundingClientRect() : slotRect;
                const pad = 4;
                if (focusRect.bottom > box.bottom - pad) {
                    scroller.scrollTop += focusRect.bottom - box.bottom + pad;
                } else if (focusRect.top < box.top + pad) {
                    scroller.scrollTop -= box.top + pad - focusRect.top;
                }
            }

            function refreshClaimButton(loc) {
                const banner = document.getElementById('claimOwnerBanner');
                if (!banner) return;
                banner.style.display = loc.providerId ? 'none' : '';
            }

            function claimReturnUrl(locationId) {
                return '/p/' + encodeURIComponent(locationId) + '?claim=1';
            }

            function claimLoginUrl(locationId) {
                return withTrackingQuery('/login.html?next=' + encodeURIComponent(claimReturnUrl(locationId)));
            }

            function locationHasClaimPhone(locationId) {
                const loc = (window.mockLocations || []).find((l) => l.id === locationId);
                return String(loc?.phone || '').replace(/\D/g, '').length >= 10;
            }

            function setClaimPhoneError(message) {
                const errEl = document.getElementById('claimPhoneError');
                if (!errEl) {
                    if (message) alert(message);
                    return;
                }
                if (!message) {
                    errEl.hidden = true;
                    errEl.textContent = '';
                    return;
                }
                errEl.hidden = false;
                errEl.textContent = message;
            }

            function showClaimOtpForm(message) {
                document.querySelectorAll('details.card-claim-phone').forEach((el) => {
                    el.open = true;
                });
                const boxes = document.querySelectorAll('.claim-otp-box');
                boxes.forEach((box) => {
                    box.hidden = false;
                    const hint = box.querySelector('.claim-otp-hint');
                    if (hint) hint.textContent = message || 'Код надіслано в Telegram. Введіть його, щоб забрати заклад.';
                });
                const input = document.querySelector('.claim-otp-box:not([hidden]) .claim-otp-input');
                try { input?.focus({ preventScroll: true }); } catch (_) { input?.focus(); }
                scrollClaimFormIntoView();
            }

            function applyClaimApiResult(locationId, data) {
                if (data?.needsRegister && data.registerUrl) {
                    location.href = withTrackingQuery(data.registerUrl);
                    return 'redirect';
                }
                if (data?.needsOtp) {
                    showClaimOtpForm(data.message || data.error);
                    return 'otp';
                }
                if (data?.pendingReview) {
                    const msg = data.message || 'Заявку надіслано, ми зателефонуємо на номер з картки і підтвердимо';
                    setClaimPhoneError('');
                    showClaimResult(msg, false);
                    try {
                        const clean = new URL(window.location.href);
                        clean.searchParams.delete('claim');
                        window.history.replaceState({}, '', clean.pathname + clean.search);
                    } catch (_) {}
                    return 'review';
                }
                return 'ok';
            }

            window.submitClaimOtp = async function(event, locationId) {
                if (event) {
                    event.preventDefault?.();
                    event.stopPropagation?.();
                }
                const input = (event?.target?.closest?.('.claim-otp-box') || document).querySelector('.claim-otp-input');
                const code = String(input?.value || document.querySelector('.claim-otp-input')?.value || '').trim();
                if (!/^\d{6}$/.test(code)) {
                    setClaimPhoneError('Введіть 6-значний код з Telegram');
                    showClaimResult('Введіть 6-значний код з Telegram', true);
                    input?.focus();
                    return;
                }
                const btn = event?.target?.closest?.('.claim-otp-btn');
                if (btn) btn.disabled = true;
                setClaimPhoneError('');
                try {
                    const res = await fetch(
                        '/api/provider/locations/' + encodeURIComponent(locationId) + '/claim/confirm',
                        {
                            method: 'POST',
                            credentials: 'same-origin',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify(Object.assign({}, analyticsBody(), { code, claimAll: true })),
                        }
                    );
                    const data = await res.json().catch(() => ({}));
                    const next = applyClaimApiResult(locationId, data);
                    if (next !== 'ok') return;
                    if (!res.ok) throw new Error(data.error || 'Не вдалося підтвердити код');
                    await loadSession();
                    updateHeaderAuthUI();
                    try {
                        const clean = new URL(window.location.href);
                        clean.searchParams.delete('claim');
                        window.history.replaceState({}, '', clean.pathname + clean.search);
                    } catch (_) {}
                    await refreshMapData();
                    noteClaimShare(locationId, data);
                    openMasterDetail(locationId, { mode: 'dive', forceMode: true });
                    if (data.alreadyOwned || !State.masterShareLocationId) {
                        const n = Number(data.claimedCount) || 0;
                        showClaimResult(
                            data.alreadyOwned ? 'Цей заклад уже ваш.' : (n > 1 ? `Готово. Закладів на ваше імʼя: ${n}.` : 'Заклад ваш.'),
                            false
                        );
                    }
                } catch (err) {
                    setClaimPhoneError(err.message || 'Помилка');
                    showClaimResult(err.message || 'Помилка', true);
                } finally {
                    if (btn) btn.disabled = false;
                }
            };

            document.addEventListener('click', (event) => {
                const otpBtn = event.target.closest?.('.claim-otp-btn');
                if (!otpBtn) return;
                event.preventDefault();
                event.stopPropagation();
                window.submitClaimOtp(event, otpBtn.getAttribute('data-claim-otp'));
            });

            window.submitClaimByPhone = async function(event, locationId) {
                if (event) {
                    event.preventDefault?.();
                    event.stopPropagation?.();
                }
                trackLocationClick(locationId, 'claim');
                if (!locationHasClaimPhone(locationId)) {
                    if (confirm('У цього закладу немає телефону для підтвердження.\n\nВідкрити форму «Повідомити про помилку», щоб ми призначили вас власником?')) {
                        openSiteFeedbackModal();
                    }
                    return;
                }
                const u = State.currentUser;
                if (u?.role === 'admin') {
                    if (confirm('Ви в акаунті адміна. Відкрити картку в адмінці, щоб призначити власника?')) {
                        location.href = '/admin?pane=locations&loc=' + encodeURIComponent(locationId);
                    }
                    return;
                }
                const phone = String(document.getElementById('claimPhoneInput')?.value || '').trim();
                if (!phone) {
                    setClaimPhoneError('Введіть телефон з картки');
                    document.getElementById('claimPhoneInput')?.focus();
                    return;
                }
                const btn = document.getElementById('claimLocBtn');
                if (btn) btn.disabled = true;
                setClaimPhoneError('');
                try {
                    const res = await fetch(
                        '/api/locations/' + encodeURIComponent(locationId) + '/claim-by-phone',
                        {
                            method: 'POST',
                            credentials: 'same-origin',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify(Object.assign({}, analyticsBody(), { phone, claimAll: true })),
                        }
                    );
                    const data = await res.json().catch(() => ({}));
                    const next = applyClaimApiResult(locationId, data);
                    if (next !== 'ok') return;
                    if (!res.ok) throw new Error(data.error || 'Не вдалося забрати заклад');
                    await loadSession();
                    updateHeaderAuthUI();
                    try {
                        const clean = new URL(window.location.href);
                        clean.searchParams.delete('claim');
                        window.history.replaceState({}, '', clean.pathname + clean.search);
                    } catch (_) {}
                    await refreshMapData();
                    noteClaimShare(locationId, data);
                    openMasterDetail(locationId, { mode: 'dive', forceMode: true });
                    if (data.alreadyOwned || !State.masterShareLocationId) {
                        const n = Number(data.claimedCount) || 0;
                        if (data.alreadyOwned) {
                            alert('Цей заклад уже ваш.');
                        } else {
                            alert(n > 1 ? `Готово. Закладів на ваше імʼя: ${n}.` : 'Заклад ваш.');
                        }
                    }
                } catch (err) {
                    setClaimPhoneError(err.message || 'Помилка');
                } finally {
                    if (btn) btn.disabled = false;
                }
            };


            function noteClaimShare(locationId, data) {
                if (!locationId || !data || data.alreadyOwned || !window.MapfixMasterShare) return;
                State.masterShareLocationId = locationId;
            }

            function masterShareHtmlFor(loc) {
                if (!loc || State.masterShareLocationId !== loc.id || !window.MapfixMasterShare) return '';
                return window.MapfixMasterShare.blockHtml({
                    locationId: loc.id,
                    title: loc.title,
                    origin: location.origin,
                    lead: 'Картку забрано. Надішліть посилання клієнтам.',
                });
            }

            function claimResultIsVisible(el) {
                if (!el || el.hidden) return false;
                const style = window.getComputedStyle(el);
                if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return false;
                const rect = el.getBoundingClientRect();
                if (rect.width < 8 || rect.height < 8) return false;
                let node = el.parentElement;
                while (node && node !== document.documentElement) {
                    const st = window.getComputedStyle(node);
                    if (st.display === 'none' || st.visibility === 'hidden') return false;
                    const ox = st.overflow;
                    const oy = st.overflowY;
                    const clips = ox === 'hidden' || ox === 'auto' || ox === 'scroll' || oy === 'hidden' || oy === 'auto' || oy === 'scroll';
                    if (clips) {
                        const parentRect = node.getBoundingClientRect();
                        const visibleH = Math.min(rect.bottom, parentRect.bottom) - Math.max(rect.top, parentRect.top);
                        const visibleW = Math.min(rect.right, parentRect.right) - Math.max(rect.left, parentRect.left);
                        if (visibleH < 12 || visibleW < 12) return false;
                    }
                    node = node.parentElement;
                }
                return true;
            }

            function hideClaimToast() {
                const toast = document.getElementById('claimResultToast');
                if (!toast) return;
                toast.hidden = true;
                toast.textContent = '';
                toast.classList.remove('is-error');
            }

            function showClaimToast(message, isError) {
                let toast = document.getElementById('claimResultToast');
                if (!toast) {
                    toast = document.createElement('div');
                    toast.id = 'claimResultToast';
                    toast.className = 'claim-result-toast';
                    toast.setAttribute('role', 'status');
                    document.body.appendChild(toast);
                }
                toast.textContent = message;
                toast.classList.toggle('is-error', Boolean(isError));
                toast.hidden = false;
            }

            function showClaimResult(message, isError) {
                const boxes = Array.from(document.querySelectorAll('[data-claim-result]'));
                if (!message) {
                    boxes.forEach((box) => {
                        box.hidden = true;
                        box.textContent = '';
                        box.classList.remove('is-error');
                    });
                    hideClaimToast();
                    return;
                }
                if (!boxes.length) {
                    alert(message);
                    return;
                }
                boxes.forEach((box) => {
                    box.hidden = false;
                    box.textContent = message;
                    box.classList.toggle('is-error', Boolean(isError));
                });
                const anyVisible = boxes.some((box) => claimResultIsVisible(box));
                if (!anyVisible) showClaimToast(message, isError);
                else hideClaimToast();
            }

            window.startCardClaim = async function(locationId, event, opts = {}) {
                if (event) {
                    event.preventDefault?.();
                    event.stopPropagation?.();
                }
                if (!opts.fromQuery) trackLocationClick(locationId, 'claim_cta_click');
                const u = State.currentUser;
                if (!u) {
                    location.href = withTrackingQuery(claimHrefFor(locationId));
                    return;
                }
                if (u.role === 'admin') {
                    if (confirm('Ви в акаунті адміна. Відкрити картку в адмінці, щоб призначити власника?')) {
                        location.href = '/admin?pane=locations&loc=' + encodeURIComponent(locationId);
                    }
                    return;
                }
                const btns = document.querySelectorAll('[data-claim-cta][data-location-id="' + locationId + '"]');
                btns.forEach((btn) => btn.setAttribute('aria-disabled', 'true'));
                showClaimResult('');
                try {
                    const res = await fetch('/api/locations/' + encodeURIComponent(locationId) + '/claim-self', {
                        method: 'POST',
                        credentials: 'same-origin',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify(Object.assign({}, analyticsBody(), { claimAll: true })),
                    });
                    const data = await res.json().catch(() => ({}));
                    const next = applyClaimApiResult(locationId, data);
                    if (next !== 'ok') return;
                    if (!res.ok) throw new Error(data.error || 'Не вдалося забрати заклад');
                    await loadSession();
                    updateHeaderAuthUI();
                    try {
                        const clean = new URL(window.location.href);
                        clean.searchParams.delete('claim');
                        window.history.replaceState({}, '', clean.pathname + clean.search);
                    } catch (_) {}
                    await refreshMapData();
                    noteClaimShare(locationId, data);
                    openMasterDetail(locationId, { mode: 'dive', forceMode: true });
                    if (data.alreadyOwned || !State.masterShareLocationId) {
                        const n = Number(data.claimedCount) || 0;
                        if (data.alreadyOwned) {
                            showClaimResult('Цей заклад уже ваш.', false);
                        } else {
                            showClaimResult(n > 1 ? `Готово. Закладів на ваше імʼя: ${n}.` : 'Заклад ваш.', false);
                        }
                    }
                } catch (err) {
                    showClaimResult(err.message || 'Помилка', true);
                } finally {
                    btns.forEach((btn) => btn.removeAttribute('aria-disabled'));
                }
            };

            document.addEventListener('click', (event) => {
                const tg = event.target.closest?.('[data-claim-tg]');
                if (!tg) return;
                const locationId = tg.getAttribute('data-location-id') || State.selectedLocation?.id;
                if (locationId) trackLocationClick(locationId, 'claim_cta_click');
            }, true);

            document.addEventListener('click', (event) => {
                const link = event.target.closest?.('[data-claim-cta]');
                if (!link) return;
                const locationId = link.getAttribute('data-location-id') || State.selectedLocation?.id;
                if (!locationId) return;
                if (link.getAttribute('aria-disabled') === 'true') {
                    event.preventDefault();
                    return;
                }
                if (!State.currentUser) {
                    trackLocationClick(locationId, 'claim_cta_click');
                    if (link.tagName === 'A') link.href = withTrackingQuery(claimHrefFor(locationId));
                    return;
                }
                event.preventDefault();
                window.startCardClaim(locationId, event);
            });

            window.claimLocationFromMap = function(locationId) {
                return window.submitClaimByPhone(null, locationId);
            };

            function manageLocationBtnHtml(loc) {
                const u = State.currentUser;
                if (!u) return '';
                if (u.role === 'admin') {
                    return `<a class="action-btn btn-route" href="/admin?pane=locations&loc=${encodeURIComponent(loc.id)}" onclick="event.stopPropagation()">⚙️ В адмінці</a>`;
                }
                if (u.role === 'provider' && loc.providerId === u.id) {
                    return `<a class="action-btn btn-route" href="/admin?editLoc=${encodeURIComponent(loc.id)}" onclick="event.stopPropagation()">✏️ Редагувати</a>`;
                }
                return '';
            }

            function openLocationInCabinet(locId) {
                const u = State.currentUser;
                const loc = window.mockLocations.find((l) => l.id === locId);
                if (!u || !loc) return;
                if (u.role === 'admin') {
                    window.location.href = '/admin?pane=locations&loc=' + encodeURIComponent(locId);
                    return;
                }
                if (u.role === 'provider' && loc.providerId === u.id) {
                    window.location.href = '/admin?editLoc=' + encodeURIComponent(locId);
                }
            }

            function renderDetailBody(loc, opts = {}) {
                const bodyBox = document.getElementById('detailBodyContent');
                const orderBar = document.getElementById('detailOrderBar');
                const priceEntries = Object.entries(loc.prices || {});
                syncClaimDock(loc, opts.mode);
                const selectedService = defaultOrderServiceName(loc);

                let scheduleRowsHtml = '';
                for (const [days, hours] of Object.entries(loc.schedule || {})) {
                    scheduleRowsHtml += `<div class="schedule-row"><span>${escapeHtml(days)}</span><b>${escapeHtml(hours)}</b></div>`;
                }
                if (!scheduleRowsHtml && loc.workingHours) {
                    scheduleRowsHtml = `<div class="schedule-row"><span>Графік</span><b>${escapeHtml(loc.workingHours)}</b></div>`;
                }
                if (!scheduleRowsHtml) {
                    scheduleRowsHtml = loc.detailLoaded
                        ? '<div style="font-size:12px;color:#94a3b8;">Графік не вказано</div>'
                        : '<div style="font-size:12px;color:#94a3b8;">Завантаження графіка…</div>';
                }

                const reviewSplit = splitCardReviews(loc);
                const reviewsTitle = cardReviewsTitle(loc, reviewSplit);
                let reviewsHtml = '';
                if (loc.reviews && loc.reviews.length > 0) {
                    loc.reviews.forEach(rev => {
                        const rating = Math.max(0, Math.min(5, Number(rev.rating) || 0));
                        const fromGoogle = String(rev.source || '').toLowerCase() === 'google_maps';
                        reviewsHtml += `
                            <div class="review-item">
                                <div class="review-top-line">
                                    <span class="review-stars">${'★'.repeat(rating)}${'☆'.repeat(5 - rating)}</span>
                                    <span>${escapeHtml(rev.date || '')}</span>
                                </div>
                                <div class="review-text">"${escapeHtml(rev.text || '')}"</div>
                                ${fromGoogle ? '<div class="review-source">Google Maps</div>' : ''}
                            </div>`;
                    });
                } else if (!loc.detailLoaded) {
                    reviewsHtml = '<div style="font-size:12px; color:#64748b; padding:5px 0;">Завантаження відгуків…</div>';
                } else if (Number(loc.reviewsCount) > 0) {
                    reviewsHtml = `<div style="font-size:12px; color:#64748b; padding:5px 0;">У Google ${Number(loc.reviewsCount)} відгуків, тексти ще не підтягнуті на карту.</div>`;
                } else {
                    reviewsHtml = '<div style="font-size:12px; color:#94a3b8; padding:5px 0;">Відгуків ще немає. Будьте першим!</div>';
                }

                const aboutText = String(loc.text || '').trim();
                const providerName = typeof getProviderName === 'function' ? getProviderName(loc) : '';
                const fullTitle = String(loc.title || '');
                const fullTitleHtml =
                    fullTitle.trim().length > 72 && fullTitle.trim() !== aboutText
                        ? `<div class="info-item" style="font-weight:700">${escapeHtml(fullTitle.trim())}</div>`
                        : '';
                const isFav = State.favoriteIds.has(loc.id);
                const distKm = Number.isFinite(loc.currentDistance)
                    ? loc.currentDistance
                    : calculateDistance(State.userCoords.lat, State.userCoords.lng, loc.lat, loc.lng);
                const distLabel = Number.isFinite(distKm) ? `${distKm.toFixed(1)} км` : '';

                const aboutHtml = `<div class="detail-about-inline">
                        <span class="detail-about-i" aria-hidden="true">i</span>
                        <div class="detail-about-copy">
                            ${fullTitleHtml}
                            ${aboutText ? `<div class="info-item" style="font-weight:500">${aboutTextHtml(aboutText)}</div>` : ''}
                            ${providerName ? `<div class="info-item">👤 ${escapeHtml(providerName)}</div>` : ''}
                            <div class="info-item">🏢 ${escapeHtml(loc.address || 'Адресу не вказано')}</div>
                            <div class="info-item">📞 ${escapeHtml(loc.phone || 'Телефон не вказано')}</div>
                            ${distLabel ? `<div class="info-item">📍 ${escapeHtml(distLabel)}</div>` : ''}
                            ${Number(loc.views) ? `<div class="info-item">👁 Переглядів: ${Number(loc.views)}</div>` : ''}
                        </div>
                    </div>`;

                let priceRowsHtml = '';
                if (!priceEntries.length) {
                    priceRowsHtml = '<div style="font-size:13px;color:#94a3b8;padding:12px 14px;">Прайс ще не додано</div>';
                } else {
                    priceRowsHtml = priceEntries
                        .map(([srvName, srvPrice]) => {
                            const free = isFreePrice(srvPrice);
                            const selected = srvName === selectedService ? ' is-selected' : '';
                            const amt = formatDisplayPrice(srvPrice) || srvPrice;
                            return `<button type="button" class="price-row${free ? ' is-free' : ''}${selected}" data-service="${escapeHtml(srvName)}">
                                <span class="price-row-name"></span>
                                <span class="price-row-amt"></span>
                            </button>`;
                        })
                        .join('');
                }

                const priceCollapsed = !priceEntries.length;
                const shareHtml = masterShareHtmlFor(loc);
                bodyBox.innerHTML = `
                    ${shareHtml}
                    <div class="profile-more">
                        <div class="profile-more-head">Адреса, графік і відгуки</div>
                        <div class="profile-more-body">
                            ${aboutHtml}
                            <div class="detail-section">
                                <h4 class="section-title">🕒 Графік роботи</h4>
                                <div class="schedule-table">${scheduleRowsHtml}</div>
                            </div>
                            <div class="detail-section">
                                <h4 class="section-title">⭐ ${escapeHtml(reviewsTitle)}</h4>
                                <div style="display:flex; flex-direction:column; gap:6px;">${reviewsHtml}</div>
                            </div>
                            <div class="detail-section" style="background:#fdfdfd; border-color:#cbd5e1">
                                <h4 class="section-title" style="color: var(--dark);">✍️ Залишити відгук</h4>
                                <div class="review-form">
                                    <div class="rating-stars-input" id="formStarsContainer">
                                        <span data-score="1" class="active">★</span>
                                        <span data-score="2" class="active">★</span>
                                        <span data-score="3" class="active">★</span>
                                        <span data-score="4" class="active">★</span>
                                        <span data-score="5" class="active">★</span>
                                    </div>
                                    <textarea class="review-textarea" id="reviewTextarea" placeholder="Поділіться враженнями від послуги..."></textarea>
                                    <button class="submit-review-btn" onclick="addNewReviewClick('${escapeHtml(loc.id)}')">Надіслати відгук</button>
                                </div>
                            </div>
                            <div class="detail-secondary-row">
                                <button type="button" class="action-btn btn-fav-header ${isFav ? 'active' : ''}" data-fav-for="${escapeHtml(loc.id)}" aria-pressed="${isFav ? 'true' : 'false'}" onclick="event.stopPropagation(); toggleFavorite('${escapeHtml(loc.id)}')">${isFav ? '★ Обране' : '☆ В обране'}</button>
                                <button type="button" class="action-btn btn-report" onclick="event.stopPropagation(); reportLocation('${escapeHtml(loc.id)}')">⚑ Скарга</button>
                                ${manageLocationBtnHtml(loc)}
                            </div>
                            ${opts.mode === 'preview' ? '' : cardNearbyMastersHtml(loc)}
                        </div>
                        <div class="profile-scroll-hint">Гортайте нижче ↓</div>
                    </div>
                    <div class="price-accordion${priceCollapsed ? ' is-collapsed' : ''}" id="detailPriceAccordion">
                        <button type="button" class="price-accordion-head" onclick="event.stopPropagation(); togglePriceAccordion(this)">
                            <span>Детальний прайс-лист</span>
                            <i class="fa-solid fa-chevron-up price-acc-chevron" aria-hidden="true"></i>
                        </button>
                        <div class="price-accordion-body" id="detailPriceList">${priceRowsHtml}</div>
                    </div>
                `;

                const shareNode = bodyBox.querySelector('[data-master-share]');
                if (shareNode && window.MapfixMasterShare) window.MapfixMasterShare.bind(shareNode);

                const priceList = document.getElementById('detailPriceList');
                if (priceList && priceEntries.length) {
                    priceList.querySelectorAll('.price-row').forEach((row, idx) => {
                        const [srvName, srvPrice] = priceEntries[idx];
                        row.querySelector('.price-row-name').textContent = srvName;
                        row.querySelector('.price-row-amt').textContent = formatDisplayPrice(srvPrice) || srvPrice;
                        row.addEventListener('click', (e) => {
                            e.stopPropagation();
                            selectPriceRow(row, loc.id, srvName);
                        });
                    });
                }

                if (orderBar) {
                    orderBar.hidden = true;
                    orderBar.innerHTML = '';
                }

                setupFormStars();
            }

            window.togglePriceAccordion = function (btn) {
                const acc = btn && btn.closest('.price-accordion');
                if (acc) acc.classList.toggle('is-collapsed');
                if (typeof map !== 'undefined' && map && map.invalidateSize) {
                    setTimeout(() => {
                        map.invalidateSize();
                        positionPinLink();
                    }, 40);
                }
            };

            window.selectPriceRow = function (row, locId, serviceName) {
                document.querySelectorAll('#detailPriceList .price-row').forEach((el) => {
                    el.classList.toggle('is-selected', el === row);
                });
                const loc = window.mockLocations.find((l) => l.id === locId);
                if (loc && serviceName) {
                    loc._selectedService = serviceName;
                }
            };

            window.orderSelectedService = function (locId) {
                const loc = window.mockLocations.find((l) => l.id === locId);
                if (!loc) return;
                const selectedRow = document.querySelector('#detailPriceList .price-row.is-selected');
                const name =
                    (selectedRow && selectedRow.getAttribute('data-service')) ||
                    loc._selectedService ||
                    defaultOrderServiceName(loc);
                placeOrder(locId, name);
            };

            function setupFormStars() {
                const stars = document.querySelectorAll('#formStarsContainer span');
                stars.forEach(star => {
                    star.onclick = () => {
                        const score = parseInt(star.getAttribute('data-score'));
                        State.formRatingScore = score;
                        stars.forEach(s => {
                            const sScore = parseInt(s.getAttribute('data-score'));
                            s.classList.toggle('active', sScore <= score);
                        });
                    };
                });
            }

            window.addNewReviewClick = async function(locId) {
                const text = document.getElementById('reviewTextarea').value.trim();
                if (!text) { alert('Будь ласка, введіть текст вашого відгуку.'); return; }
                if (!State.currentUser || State.currentUser.role !== 'client') {
                    if (confirm('Відгуки можуть залишати клієнти. Увійти?')) {
                        location.href = withTrackingQuery('/login.html?next=' + encodeURIComponent('/p/' + encodeURIComponent(locId)));
                    }
                    return;
                }
                try {
                    const res = await fetch(`/api/locations/${encodeURIComponent(locId)}/reviews`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        credentials: 'same-origin',
                        body: JSON.stringify({ text, rating: State.formRatingScore }),
                    });
                    const data = await res.json();
                    if (!res.ok) throw new Error(data.error || 'Помилка');
                    trackLocationClick(locId, 'review');
                    const loc = window.mockLocations.find((l) => l.id === locId);
                    if (loc) {
                        loc.detailSeq = (loc.detailSeq || 0) + 1;
                        loc.detailLoaded = true;
                        loc.reviews = data.reviews || loc.reviews;
                        loc.rating = data.rating;
                        loc.reviewsCount = data.reviewsCount;
                    }
                    openMasterDetail(locId, { mode: 'dive', forceMode: true });
                } catch (err) {
                    alert(err.message);
                }
            };

            window.closeMasterDetail = function(opts = {}) {
                const detailView = document.getElementById('sidebar-detail-view');
                const canFold =
                    !opts.folded &&
                    !reducedMotion() &&
                    appShell.classList.contains('poster-anchored') &&
                    detailView &&
                    detailView.classList.contains('show') &&
                    !detailView.classList.contains('is-folding');
                if (canFold) {
                    const gen = ++posterLayoutGen;
                    detailView.classList.add('is-folding');
                    detailView.classList.remove('poster-fresh');
                    document.getElementById('pinLinkSvg')?.classList.remove('is-on');
                    document.getElementById('pinPoster')?.classList.remove('is-in');
                    setTimeout(() => {
                        if (gen !== posterLayoutGen) return;
                        window.closeMasterDetail(Object.assign({}, opts, { folded: true }));
                    }, 260);
                    return;
                }
                const pinGen = ++posterLayoutGen;
                detailView.classList.remove('show', 'mode-preview', 'mode-dive');
                clearPosterChrome();
                resetPosterPlacement();
                document.getElementById('pinLinkSvg')?.classList.remove('is-on');
                document.getElementById('pinPoster')?.classList.remove('is-in');
                setTimeout(() => {
                    if (pinGen !== posterLayoutGen) return;
                    clearPinPaths();
                }, reducedMotion() ? 0 : 220);
                appShell.classList.remove('sheet-dive', 'sheet-peek', 'showing-location');
                if (opts.fromSwipe) {
                    appShell.classList.remove('sheet-expanded', 'sheet-browse');
                }
                const headerBox = document.getElementById('detailHeaderContent');
                if (headerBox) headerBox.innerHTML = '';
                const heroBox = document.getElementById('detailHeroContent');
                if (heroBox) heroBox.innerHTML = '';
                const orderBar = document.getElementById('detailOrderBar');
                if (orderBar) {
                    orderBar.hidden = true;
                    orderBar.innerHTML = '';
                }
                State.selectedLocation = null;
                State.detailMode = null;
                seoListingTouched = true;
                highlightSelectedMarker(null);
                if (State.service) {
                    renderLocationList();
                    syncMapMarkers();
                }
                applyPageSeoFromState();
                renderRecentViewed();
                syncSheetChrome();
            };

            window.panToMaster = function(lat, lng) {
                map.setView([lat, lng], 15);
                if (isMobileLayout()) {
                    revealMobileSheet('peek');
                    setTimeout(() => map.invalidateSize(), 400);
                }
            };

            window.openGoogleMapsDirections = function(locId) {
                const loc = window.mockLocations.find((l) => l.id === locId);
                if (!loc) return;

                const lat = Number(loc.lat);
                const lng = Number(loc.lng);
                const address = String(loc.address || '').trim();
                let url;

                if (Number.isFinite(lat) && Number.isFinite(lng)) {
                    url = `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;
                } else if (address) {
                    url = `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(address)}`;
                } else {
                    return;
                }

                trackLocationClick(locId, 'directions');
                window.open(url, '_blank', 'noopener,noreferrer');
            };

            function formatSheetDistance(km) {
                if (!Number.isFinite(km)) return '';
                if (km < 1) return Math.max(50, Math.round(km * 1000 / 50) * 50) + ' м';
                return km.toFixed(1).replace('.', ',') + ' км';
            }

            function providerPriceLabel(loc) {
                if (State.service) {
                    return formatDisplayPrice(findServicePrice(loc, State.service.name)) || 'ціну уточнюйте';
                }
                const amounts = Object.values(loc.prices || {})
                    .map((value) => parseInt(String(value).replace(/[^\d]/g, ''), 10))
                    .filter((n) => Number.isFinite(n) && n > 0)
                    .sort((a, b) => a - b);
                if (!amounts.length) return '';
                return 'від ' + amounts[0].toLocaleString('uk-UA') + ' грн';
            }

            function bindProviderCard(card, loc) {
                card.addEventListener('click', () => {
                    openMasterDetail(loc.id, { mode: 'dive' });
                });
                card.querySelectorAll('a, button').forEach((el) => {
                    el.addEventListener('click', (event) => event.stopPropagation());
                });
            }

            function buildProviderCard(loc) {
                const card = document.createElement('div');
                card.className = 'provider-card' + (State.selectedLocation?.id === loc.id ? ' active' : '');
                const catName = categoryLabel(window.masterCatalog?.[loc.cat]?.name || '');
                const dist = formatSheetDistance(loc.currentDistance);
                const bits = [catName, dist].filter(Boolean).join(' · ');
                const open = loc.openStatus === 'open';
                const price = providerPriceLabel(loc);
                const phone = String(loc.phone || '').trim();
                const tel = phone ? 'tel:' + phone.replace(/[^\d+]/g, '') : '';
                card.innerHTML = `
                    <div class="provider-main">
                        <h2 class="provider-title">${escapeHtml(loc.title)}</h2>
                        ${bits ? `<p class="provider-sub">${escapeHtml(bits)}</p>` : ''}
                        <div class="provider-meta">
                            <span class="rating-block"><span class="star-icon">★</span><span>${Number(loc.rating || 0).toFixed(1)}</span></span>
                            <span class="status-badge ${open ? 'open' : 'closed'}">${open ? 'Зараз працює' : 'Зачинено'}</span>
                        </div>
                    </div>
                    <div class="provider-side">
                        ${price ? `<span class="provider-card-price">${escapeHtml(price)}</span>` : ''}
                        ${tel ? `<a class="provider-call" href="${escapeHtml(tel)}">Подзвонити</a>` : ''}
                    </div>`;
                bindProviderCard(card, loc);
                return card;
            }

            function renderLocationList() {
                const contentContainer = sidebarContent;
                contentContainer.innerHTML = '';

                if (!State.service && !State.subcategory && !State.category) return;
                if (!Array.isArray(window.mockLocations)) return;

                resolveServiceFallback();
                let filtered = window.mockLocations.filter((loc) => locationMatchesMapFilter(loc));

                filtered.forEach(loc => { loc.currentDistance = calculateDistance(State.userCoords.lat, State.userCoords.lng, loc.lat, loc.lng); });

                if (State.sortType === 'distance') filtered.sort((a, b) => a.currentDistance - b.currentDistance);
                else if (State.sortType === 'rating') filtered.sort((a, b) => b.rating - a.rating);
                else if (State.sortType === 'alphabet') filtered.sort((a, b) => a.title.localeCompare(b.title, 'uk'));
                else if (State.sortType === 'price' && State.service) {
                    const parsePrice = (pStr) => pStr ? parseInt(String(pStr).replace(/[^0-9]/g, ''), 10) || Infinity : Infinity;
                    filtered.sort((a, b) =>
                        parsePrice(findServicePrice(a, State.service.name)) - parsePrice(findServicePrice(b, State.service.name))
                    );
                }

                const label = State.service?.name
                    || (State.subcategory && (window.masterCatalog?.[State.category]?.subcats?.[State.subcategory]?.name || State.subcategory))
                    || (State.category && (window.masterCatalog?.[State.category]?.name || State.category))
                    || '';
                if (State.service && catalogServiceLog) {
                    logAnalyticsSearch(label, 'catalog', filtered.length, {
                        service: State.service.name,
                        subcategory: State.serviceFallback === 'category' ? undefined : State.subcategory || undefined,
                        area: State.area || undefined,
                    });
                }

                if (filtered.length === 0) {
                    const known = State.category ? 'Поки немає фахівців у цій категорії. Якщо це ваша послуга, додайте картку безкоштовно.' : 'Нічого не знайдено.';
                    const extra = disclaimerText(State.category);
                    contentContainer.innerHTML = '<div class="catalog-empty-note">' + escapeHtml(known) + (extra ? '<p class="service-disclaimer">' + escapeHtml(extra) + '</p>' : '') + '</div>';
                    return;
                }

                if (State.searchNote && State.serviceFallback) {
                    const note = document.createElement('div');
                    note.className = 'search-fallback-note';
                    note.style.cssText = 'color:#64748b;font-size:12px;text-align:center;padding:8px 16px 0;line-height:1.4';
                    note.textContent = State.searchNote;
                    contentContainer.appendChild(note);
                }

                filtered.forEach((loc) => contentContainer.appendChild(buildProviderCard(loc)));
            }

            function normalizeLocationSearch(value) {
                return String(value || '')
                    .toLocaleLowerCase('uk-UA')
                    .replace(/[’'`]/g, '')
                    .replace(/\s+/g, ' ')
                    .trim();
            }

            function getProviderName(loc) {
                return loc.providerId
                    ? window.providerProfiles?.[loc.providerId]?.companyName || ''
                    : '';
            }

            function locationMatchesSearch(loc, query = State.locationSearchQuery) {
                const words = normalizeLocationSearch(query).split(' ').filter(Boolean);
                if (!words.length) return false;
                const searchable = normalizeLocationSearch([
                    loc.title,
                    loc.address,
                    getProviderName(loc),
                    locationOffersDiscreetService(loc) ? 'Еротичний масаж' : '',
                ].filter(Boolean).join(' '));
                return words.every((word) => searchable.includes(word));
            }

            function getLocationSearchResults(query = State.locationSearchQuery) {
                return window.mockLocations.filter((loc) => {
                    if (!locationMatchesSearch(loc, query)) return false;
                    if (State.onlyOpen && loc.openStatus !== 'open') return false;
                    if (!State.radiusKm) return true;
                    const lat = Number(loc.lat);
                    const lng = Number(loc.lng);
                    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
                    const center = State.geoReady
                        ? State.userCoords
                        : { lat: map.getCenter().lat, lng: map.getCenter().lng };
                    return calculateDistance(center.lat, center.lng, lat, lng) <= State.radiusKm;
                });
            }

            function renderLocationSearchResults() {
                sidebarContent.innerHTML = '';
                const results = getLocationSearchResults();
                logAnalyticsSearch(State.locationSearchQuery, 'map', results.length);
                if (!results.length) {
                    sidebarContent.innerHTML = '<div style="color:#64748b;font-size:12px;text-align:center;padding:20px">Салонів, майстрів або адрес не знайдено.</div>';
                    return;
                }

                results.forEach((loc) => {
                    loc.currentDistance = calculateDistance(
                        State.userCoords.lat,
                        State.userCoords.lng,
                        loc.lat,
                        loc.lng
                    );
                });
                results.sort((a, b) => a.currentDistance - b.currentDistance);

                results.forEach((loc) => sidebarContent.appendChild(buildProviderCard(loc)));
            }

            function setSeoMeta(attr, key, content) {
                let el = document.head.querySelector(`meta[${attr}="${key}"]`);
                if (!el) {
                    el = document.createElement('meta');
                    el.setAttribute(attr, key);
                    document.head.appendChild(el);
                }
                el.setAttribute('content', content);
            }
            // Same formulas as CAT_COPY / SUB_COPY in seo.js. {p} is « у Києві» or « на …».
            const CLIENT_CAT_SEO = {
                home: {
                    h1: 'Сантехнік і майстер додому{p}',
                    title: 'Сантехнік і майстер додому{p} | Mapfix',
                    description: 'Сантехнік, електрик і майстер додому{p}. Без комісій — дивіться графік, ціни й телефонуйте напряму на карті Mapfix.',
                },
                auto: {
                    h1: 'СТО, шиномонтаж і автосервіс{p}',
                    title: 'СТО, шиномонтаж і автосервіс{p} | Mapfix',
                    description: 'Автосервіс, шиномонтаж і СТО{p}. Порівняйте майстрів на карті й зателефонуйте без комісії посередника.',
                },
                repair: {
                    h1: 'Ремонт техніки{p}',
                    title: 'Ремонт техніки{p} — майстри на карті | Mapfix',
                    description: 'Ремонт побутової техніки{p}. Знайдіть майстра поруч, перегляньте відгуки й замовте послугу на Mapfix.',
                },
                beauty: {
                    h1: 'Салони краси та майстри{p}',
                    title: 'Салони краси, манікюр, барбер{p} | Mapfix',
                    description: 'Манікюр, барбершоп і салони краси{p}. Оберіть майстра на карті Mapfix без комісій.',
                },
                pets: {
                    h1: 'Грумінг і ветеринар{p}',
                    title: 'Грумінг, ветклініка{p} | Mapfix',
                    description: 'Грумінг і ветеринарні послуги{p}. Оберіть майстра на карті Mapfix без комісій.',
                },
                education: {
                    h1: 'Репетитори та школи{p}',
                    title: 'Репетитори, курси{p} | Mapfix',
                    description: 'Репетитори, курси й школи{p}. Порівняйте на карті Mapfix і зателефонуйте напряму.',
                },
                sport: {
                    h1: 'Спорт і тренери{p}',
                    title: 'Спортзал, тренер{p} | Mapfix',
                    description: 'Спортзали, тренери й секції{p}. Знайдіть поруч на карті Mapfix.',
                },
                rental: {
                    h1: 'Оренда інструменту{p}',
                    title: 'Оренда інструменту{p} | Mapfix',
                    description: 'Оренда інструменту та техніки{p}. Дивіться на карті Mapfix і телефонуйте без комісії.',
                },
                medical: {
                    h1: 'Стоматологія та медичні послуги{p}',
                    title: 'Стоматологія та медичні послуги{p} | Mapfix',
                    description: 'Стоматологія та медичні послуги{p}. Оберіть клініку на карті Mapfix і телефонуйте напряму, без комісії.',
                },
                food: {
                    h1: 'Їжа поруч{p}',
                    title: 'Їжа та заклади{p} | Mapfix',
                    description: 'Заклади харчування{p} на карті Mapfix. Телефонуйте напряму, без комісій.',
                },
                furniture: {
                    h1: 'Меблі на замовлення{p}',
                    title: 'Меблі, збірка меблів{p} | Mapfix',
                    description: 'Збірка й виготовлення меблів{p}. Майстри на карті Mapfix без комісії посередника.',
                },
            };
            const CLIENT_SUB_SEO = {
                'home/plumber': {
                    h1: 'Сантехнік{p}',
                    title: 'Сантехнік{p} — виклик майстра | Mapfix',
                    description: 'Сантехнік{p}: засмічення, змішувач, унітаз, підключення техніки. Дивіться майстрів на карті й телефонуйте без комісії.',
                },
                'home/electrician': {
                    h1: 'Електрик{p}',
                    title: 'Електрик{p} — розетка, щиток, люстра | Mapfix',
                    description: 'Електрик{p}: розетка, люстра, проводка, електрощит. Порівняйте майстрів на карті Mapfix і зателефонуйте напряму.',
                },
                'home/handyman': {
                    h1: 'Майстер на годину{p}',
                    title: 'Майстер на годину{p} — дрібний ремонт | Mapfix',
                    description: 'Чоловік на годину{p}: полиця, телевізор, дрібний ремонт. Без комісій — телефонуйте майстру з карти Mapfix.',
                },
                'auto/tyres': {
                    h1: 'Шиномонтаж{p}',
                    title: 'Шиномонтаж{p} — заміна шин | Mapfix',
                    description: 'Шиномонтаж{p}: сезонна заміна, балансування. Оберіть сервіс на карті Mapfix і запишіться без комісії.',
                },
                'auto/auto_repair': {
                    h1: 'СТО і ремонт авто{p}',
                    title: 'СТО і ремонт авто{p} — ходова, двигун, ТО | Mapfix',
                    description: 'СТО і ремонт авто{p}: ходова, двигун, ТО. Дивіться майстрів на карті Mapfix, графік і телефон — дзвоніть напряму, без комісії.',
                },
                'auto/auto_electric': {
                    h1: 'Автоелектрик{p}',
                    title: 'Автоелектрик{p} — генератор, стартер, проводка | Mapfix',
                    description: 'Автоелектрик{p}: генератор, стартер, проводка. Дивіться майстрів на карті Mapfix, графік і телефон — дзвоніть напряму, без комісії.',
                },
                'auto/wash': {
                    h1: 'Автомийка{p}',
                    title: 'Автомийка{p} — мийка кузова й салону | Mapfix',
                    description: 'Автомийка{p}: мийка кузова й салону. Дивіться майстрів на карті Mapfix, графік і телефон — дзвоніть напряму, без комісії.',
                },
                'beauty/nails': {
                    h1: 'Манікюр{p}',
                    title: 'Манікюр{p} — манікюр, педикюр, нарощування | Mapfix',
                    description: 'Манікюр{p}: манікюр, педикюр, нарощування. Дивіться майстрів на карті Mapfix, графік і телефон — дзвоніть напряму, без комісії.',
                },
                'beauty/barber': {
                    h1: 'Барбершоп{p}',
                    title: 'Барбершоп{p} — чоловіча стрижка й борода | Mapfix',
                    description: 'Барбершоп{p}: чоловіча стрижка й борода. Дивіться майстрів на карті Mapfix, графік і телефон — дзвоніть напряму, без комісії.',
                },
                'beauty/hair': {
                    h1: 'Перукарня{p}',
                    title: 'Перукарня{p} — стрижки, фарбування, укладка | Mapfix',
                    description: 'Перукарня{p}: стрижки, фарбування, укладка. Дивіться майстрів на карті Mapfix, графік і телефон — дзвоніть напряму, без комісії.',
                },
                'beauty/massage': {
                    h1: 'Масаж{p}',
                    title: 'Масаж{p} — класичний і лікувальний масаж | Mapfix',
                    description: 'Масаж{p}: класичний і лікувальний масаж. Дивіться майстрів на карті Mapfix, графік і телефон — дзвоніть напряму, без комісії.',
                },
                'home/cleaning': {
                    h1: 'Прибирання{p}',
                    title: 'Прибирання{p} — квартири, після ремонту, вікна | Mapfix',
                    description: 'Прибирання{p}: квартири, після ремонту, вікна. Дивіться майстрів на карті Mapfix, графік і телефон — дзвоніть напряму, без комісії.',
                },
                'home/locksmith': {
                    h1: 'Відкриття і заміна замків{p}',
                    title: 'Відкриття і заміна замків{p} — аварійне відкриття, заміна личинки | Mapfix',
                    description: 'Відкриття і заміна замків{p}: аварійне відкриття, заміна личинки. Дивіться майстрів на карті Mapfix, графік і телефон — дзвоніть напряму, без комісії.',
                },
                'repair/appliances': {
                    h1: 'Ремонт побутової техніки{p}',
                    title: 'Ремонт побутової техніки{p} — пральна машина, холодильник, плита | Mapfix',
                    description: 'Ремонт побутової техніки{p}: пральна машина, холодильник, плита. Дивіться майстрів на карті Mapfix, графік і телефон — дзвоніть напряму, без комісії.',
                },
                'repair/phones': {
                    h1: 'Ремонт телефонів{p}',
                    title: 'Ремонт телефонів{p} — екран, батарея, роз\'єм | Mapfix',
                    description: 'Ремонт телефонів{p}: екран, батарея, роз\'єм. Дивіться майстрів на карті Mapfix, графік і телефон — дзвоніть напряму, без комісії.',
                },
                'pets/grooming': {
                    h1: 'Грумінг{p}',
                    title: 'Грумінг{p} — стрижка й догляд за тваринами | Mapfix',
                    description: 'Грумінг{p}: стрижка й догляд за тваринами. Дивіться майстрів на карті Mapfix, графік і телефон — дзвоніть напряму, без комісії.',
                },
                'medical/dentistry': {
                    h1: 'Стоматологія{p}',
                    title: 'Стоматологія{p} — стоматолог поруч | Mapfix',
                    description: 'Стоматологія{p}: консультація, чистка зубів, пломба, відбілювання. Оберіть стоматолога на карті Mapfix і зателефонуйте напряму, без комісії.',
                },
                'home/ac_climate': {
                    h1: 'Ремонт і встановлення кондиціонерів{p}',
                    title: 'Ремонт і встановлення кондиціонерів{p} | Mapfix',
                    description: 'Ремонт і встановлення кондиціонерів{p}: монтаж спліт-системи, чистка і заправка фреону. Дивіться майстрів на карті Mapfix і телефонуйте без комісії.',
                },
                'repair/computers': {
                    h1: 'Ремонт комп\'ютерів і ноутбуків{p}',
                    title: 'Ремонт комп\'ютерів і ноутбуків{p} | Mapfix',
                    description: 'Ремонт комп\'ютерів і ноутбуків{p}: діагностика, чистка, встановлення Windows, заміна диска. Оберіть майстра на карті Mapfix і зателефонуйте напряму.',
                },
                'beauty/brows': {
                    h1: 'Брови: корекція, ламінування{p}',
                    title: 'Брови{p}: корекція, ламінування | Mapfix',
                    description: 'Корекція, ламінування і фарбування брів{p}. Нарощування вій — на карті Mapfix, телефонуйте майстру напряму, без комісії.',
                },
                'repair/shoes': {
                    h1: 'Ремонт взуття{p}',
                    title: 'Ремонт взуття{p} — набійки, підошва, блискавка | Mapfix',
                    description: 'Ремонт взуття{p}: набійки, підошва, блискавка. Дивіться майстрів на карті Mapfix, графік і телефон — дзвоніть напряму, без комісії.',
                },
                'repair/keys': {
                    h1: 'Виготовлення ключів{p}',
                    title: 'Виготовлення ключів{p} — дублікати, домофонні й чип-ключі | Mapfix',
                    description: 'Виготовлення ключів{p}: дублікати, домофонні й чип-ключі. Дивіться майстрів на карті Mapfix, графік і телефон — дзвоніть напряму, без комісії.',
                },
                'beauty/cosmetology': {
                    h1: 'Косметолог{p}',
                    title: 'Косметолог{p} — чистка обличчя, пілінг, догляд | Mapfix',
                    description: 'Косметолог{p}: чистка обличчя, пілінг, догляд. Дивіться майстрів на карті Mapfix, графік і телефон — дзвоніть напряму, без комісії.',
                },
                'beauty/makeup': {
                    h1: 'Макіяж{p}',
                    title: 'Макіяж{p} — денний, вечірній, весільний | Mapfix',
                    description: 'Макіяж{p}: денний, вечірній, весільний. Дивіться майстрів на карті Mapfix, графік і телефон — дзвоніть напряму, без комісії.',
                },
                'sport/fitness': {
                    h1: 'Фітнес і йога{p}',
                    title: 'Фітнес і йога{p} — тренування, абонемент, йога | Mapfix',
                    description: 'Фітнес і йога{p}: тренування, абонемент, йога. Дивіться майстрів на карті Mapfix, графік і телефон — дзвоніть напряму, без комісії.',
                },
                'home/renovation': {
                    h1: 'Ремонт квартир{p}',
                    title: 'Ремонт квартир{p} — шпалери, плитка, фарбування, гіпсокартон | Mapfix',
                    description: 'Ремонт квартир{p}: шпалери, плитка, фарбування, гіпсокартон. Дивіться майстрів на карті Mapfix, графік і телефон — дзвоніть напряму, без комісії.',
                },
                'home/gas_appliances': {
                    h1: 'Ремонт газових котлів і колонок{p}',
                    title: 'Ремонт газових котлів і колонок{p} — газовий котел, колонка, плита | Mapfix',
                    description: 'Ремонт газових котлів і колонок{p}: газовий котел, колонка, плита. Дивіться майстрів на карті Mapfix, графік і телефон — дзвоніть напряму, без комісії.',
                },
                'legal/notary': {
                    h1: 'Нотаріус{p}',
                    title: 'Нотаріус{p} — довіреність, заповіт, спадщина, засвідчення | Mapfix',
                    description: 'Нотаріус{p}: довіреність, заповіт, спадщина, засвідчення. Дивіться майстрів на карті Mapfix, графік і телефон — дзвоніть напряму, без комісії.',
                },
                'legal/lawyer': {
                    h1: 'Юрист і адвокат{p}',
                    title: 'Юрист і адвокат{p} — консультація, договір, захист у справі | Mapfix',
                    description: 'Юрист і адвокат{p}: консультація, договір, захист у справі. Дивіться майстрів на карті Mapfix, графік і телефон — дзвоніть напряму, без комісії.',
                },
                'legal/accountant': {
                    h1: 'Бухгалтер{p}',
                    title: 'Бухгалтер{p} — ФОП, звітність, податки | Mapfix',
                    description: 'Бухгалтер{p}: ФОП, звітність, податки. Дивіться майстрів на карті Mapfix, графік і телефон — дзвоніть напряму, без комісії.',
                },
                'food/cakes': {
                    h1: 'Торти на замовлення{p}',
                    title: 'Торти на замовлення{p} — торт, бенто, весільний і дитячий торт | Mapfix',
                    description: 'Торти на замовлення{p}: торт, бенто, весільний і дитячий торт. Дивіться майстрів на карті Mapfix, графік і телефон — дзвоніть напряму, без комісії.',
                },
                'events/photo_video': {
                    h1: 'Фотограф і відеограф{p}',
                    title: 'Фотограф і відеограф{p} — фотосесія, весілля, відеозйомка | Mapfix',
                    description: 'Фотограф і відеограф{p}: фотосесія, весілля, відеозйомка. Дивіться майстрів на карті Mapfix, графік і телефон — дзвоніть напряму, без комісії.',
                },
                'education/creative': {
                    h1: 'Творчі заняття{p}',
                    title: 'Творчі заняття{p} — малювання, музика, вокал, гітара | Mapfix',
                    description: 'Творчі заняття{p}: малювання, музика, вокал, гітара. Дивіться майстрів на карті Mapfix, графік і телефон — дзвоніть напряму, без комісії.',
                },
                'beauty/depilation': {
                    h1: 'Депіляція та епіляція{p}',
                    title: 'Депіляція та епіляція{p} | Mapfix',
                    description: 'Депіляція та епіляція{p}: шугаринг, віск і лазер. Запишіться до майстра на карті Mapfix без комісії посередника.',
                },
            };
            function fillSeoPlace(row, place) {
                const fill = (value) => String(value || '').replaceAll('{p}', place);
                return { h1: fill(row.h1), title: fill(row.title), description: fill(row.description) };
            }
            function canonicalHrefFor(url) {
                try {
                    const parsed = new URL(url, 'https://www.mapfix.com.ua');
                    let path = parsed.pathname || '/';
                    if (path.length > 1 && path.endsWith('/')) path = path.slice(0, -1);
                    const page = parsed.searchParams.get('page') || '';
                    const pageQs = /^[1-9]\d*$/.test(page) && page !== '1' ? `?page=${page}` : '';
                    return 'https://www.mapfix.com.ua' + path + pageQs;
                } catch (_) {
                    return 'https://www.mapfix.com.ua/';
                }
            }
            function applyPageSeo({ title, description, keywords, url, h1 }) {
                document.title = title;
                setSeoMeta('name', 'description', description);
                setSeoMeta('name', 'keywords', keywords);
                setSeoMeta('property', 'og:title', title);
                setSeoMeta('property', 'og:description', description);
                const canonical = canonicalHrefFor(url);
                setSeoMeta('property', 'og:url', canonical);
                setSeoMeta('name', 'twitter:title', title);
                setSeoMeta('name', 'twitter:description', description);
                let canon = document.querySelector('link[rel="canonical"]');
                if (!canon) {
                    canon = document.createElement('link');
                    canon.rel = 'canonical';
                    document.head.appendChild(canon);
                }
                canon.setAttribute('href', canonical);
                if (h1 && navTitle) navTitle.textContent = h1;
            }
            function restoreServerHead() {
                if (serverHead.title) document.title = serverHead.title;
                if (serverHead.description) setSeoMeta('name', 'description', serverHead.description);
                if (serverHead.keywords) setSeoMeta('name', 'keywords', serverHead.keywords);
                if (serverHead.ogTitle) setSeoMeta('property', 'og:title', serverHead.ogTitle);
                if (serverHead.ogDescription) setSeoMeta('property', 'og:description', serverHead.ogDescription);
                if (serverHead.ogUrl) setSeoMeta('property', 'og:url', serverHead.ogUrl);
                if (serverHead.twTitle) setSeoMeta('name', 'twitter:title', serverHead.twTitle);
                if (serverHead.twDescription) setSeoMeta('name', 'twitter:description', serverHead.twDescription);
                const canon = document.querySelector('link[rel="canonical"]');
                if (canon && serverHead.canonical) canon.setAttribute('href', serverHead.canonical);
                if (navTitle && serverHead.h1) navTitle.textContent = serverHead.h1;
            }
            function syncAddressToServerPath() {
                try {
                    const cur = new URL(window.location.href);
                    const target = new URL(shareUrlFromState(), window.location.origin);
                    const page = (serverHead.path.match(/[?&]page=(\d+)/) || [])[1];
                    if (page && page !== '1') target.searchParams.set('page', page);
                    const next = target.pathname + target.search;
                    if (cur.pathname + cur.search !== next) history.replaceState(history.state, '', next);
                } catch (_) {}
            }
            function clientListingSeo() {
                const place = cityScopeTitle();
                const placeName = areaPlaceName();
                if (State.selectedLocation) {
                    const loc = State.selectedLocation;
                    const catName = categoryLabel(window.masterCatalog?.[loc.cat]?.name || loc.cat || 'майстер');
                    const rawTitle = tidyCardTitle(loc.title || 'Майстер') || 'Майстер';
                    const shortTitle = rawTitle.slice(0, 58);
                    const about = String(loc.text || '').replace(/\s+/g, ' ').trim();
                    const importStub =
                        !about ||
                        /^(?:імпортовано з google (?:maps|places)|імпортовано з openstreetmap|знайдено в openstreetmap|імпортовано з csv)\b/i.test(about) ||
                        /^знайдено на google maps[.!?]?$/i.test(about) ||
                        /^тип:\s*[a-z0-9_]+(?:\s*,\s*[a-z0-9_]+){0,12}[.!?]?$/i.test(about);
                    if (hasAwkwardCardTitle(loc.title) || hasAwkwardCardTitle(rawTitle)) {
                        const subKey = (Array.isArray(loc.subcats) ? loc.subcats : [])[0] || '';
                        const service = locationOffersDiscreetService(loc)
                            ? 'Еротичний масаж'
                            : categoryLabel(
                                window.masterCatalog?.[loc.cat]?.subcats?.[subKey]?.name || catName || 'Послуга'
                            );
                        const street = String(loc.address || '')
                            .split(',')
                            .map((part) => part.replace(/\s+/g, ' ').trim())
                            .filter(Boolean);
                        const streetBit = street.length
                            ? street[0].replace(/^вулиця\s+/i, 'вул. ') + (street[1] && /^\d/.test(street[1]) ? ', ' + street[1] : '')
                            : '';
                        const bits = [];
                        const phoneOk = String(loc.phone || '').replace(/\D/g, '').length >= 10;
                        const hoursOk = Boolean(loc.workingHours) || Object.keys(loc.schedule || {}).length > 0;
                        const reviewsOk = Array.isArray(loc.reviews) && loc.reviews.some((rev) => {
                            const source = String(rev?.source || '').toLowerCase();
                            return (!source || source === 'mapfix') && Number(rev.rating) > 0 && String(rev.text || '').trim().length >= 3;
                        });
                        if (reviewsOk) bits.push('відгуки');
                        if (phoneOk) bits.push('телефон');
                        if (hoursOk) bits.push('години');
                        const place = streetBit ? ' на ' + streetBit : '';
                        const facts = bits.length ? ' — ' + bits.join(', ') : '';
                        const description = (service + (streetBit ? ' на ' + streetBit : '') + '. ' +
                            (phoneOk
                                ? 'Телефон є на картці, телефонуйте напряму, без комісії.'
                                : 'Дивіться контакти на картці Mapfix і домовляйтесь напряму, без комісії.'))
                            .replace(/\s+,/g, ',')
                            .replace(/\s+/g, ' ')
                            .trim();
                        return {
                            h1: rawTitle,
                            title: (service + place + facts + ' | Mapfix').replace(/\s+,/g, ',').replace(/\s+/g, ' ').trim(),
                            description: description.length <= 160 ? description : description.slice(0, 159).replace(/\s+\S*$/, '').trim() + '…',
                            keywords: `${shortTitle}, ${service}, майстер додому, Київ, Mapfix`,
                        };
                    }
                    const description = importStub
                        ? `${shortTitle}: ${loc.address || 'Київ'}. Телефон і маршрут на карті Mapfix. Без комісії, напряму до майстра.`
                        : about.length <= 160
                          ? about
                          : about.slice(0, 159).replace(/\s+\S*$/, '').trim() + '…';
                    return {
                        h1: rawTitle,
                        title: `${shortTitle} — ${catName} | Mapfix`,
                        description,
                        keywords: `${shortTitle}, ${catName}, майстер додому, Київ, Mapfix`,
                    };
                }
                if (State.category) {
                    const cat = window.masterCatalog?.[State.category];
                    const subKey = State.subcategory;
                    const subRow = subKey ? CLIENT_SUB_SEO[`${State.category}/${subKey}`] : null;
                    if (subRow) {
                        const filled = fillSeoPlace(subRow, place);
                        return {
                            ...filled,
                            keywords: `${filled.h1}, ${placeName || 'Київ'}, Mapfix`,
                        };
                    }
                    if (!subKey && CLIENT_CAT_SEO[State.category]) {
                        const filled = fillSeoPlace(CLIENT_CAT_SEO[State.category], place);
                        return {
                            ...filled,
                            keywords: `${filled.h1}, ${placeName || 'Київ'}, майстер додому, Mapfix`,
                        };
                    }
                    const name = categoryLabel((subKey && cat?.subcats?.[subKey]?.name) || cat?.name || State.category);
                    return {
                        h1: `${name}${place}`,
                        title: `${name}${place} — майстри поруч | Mapfix`,
                        description: `${name}${place}. Майстер додому, ремонт — оберіть виконавця на карті Mapfix.`,
                        keywords: `${name}, ${placeName || 'Київ'}, майстер додому, сантехнік Київ, ремонт, Mapfix`,
                    };
                }
                if (placeName) {
                    return {
                        h1: `Майстри${place}`,
                        title: `Майстри${place} — карта послуг Mapfix`,
                        description: `Карта майстрів${place}: сантехнік, ремонт, автосервіс. Телефонуйте напряму, без комісій посередника.`,
                        keywords: `майстер ${placeName}, сантехнік ${placeName}, ремонт ${placeName}, Mapfix`,
                    };
                }
                return {
                    h1: 'Майстри та ремонт у Києві',
                    title: 'Mapfix — майстер додому, сантехнік Київ, ремонт поруч',
                    description: 'Карта майстрів у Києві: сантехнік, ремонт квартири, майстер додому. Знайдіть виконавця поруч — безкоштовно, без комісії, напряму до майстра.',
                    keywords: 'майстер додому, сантехнік Київ, ремонт, майстер Київ, карта послуг, сантехнік, електрик, ремонт квартири, Mapfix',
                };
            }
            function shareUrlFromState() {
                const origin = window.location.origin;
                const cur = new URLSearchParams(window.location.search);
                const next = new URLSearchParams();
                if (State.selectedLocation && cur.get('claim') === '1') next.set('claim', '1');
                ['add', 'feedback', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'fbclid', 'gclid', 'ttclid', 'yclid'].forEach((k) => {
                    const v = cur.get(k);
                    if (v) next.set(k, v);
                });
                const qs = next.toString();
                return origin + sharePathFromState() + (qs ? '?' + qs : '');
            }
            function applyPageSeoFromState() {
                const serverPath = serverHead.path.split('?')[0];
                const onServerPath = sharePathFromState() === serverPath;
                if (!seoListingTouched || onServerPath) {
                    restoreServerHead();
                    if (seoListingTouched && onServerPath) syncAddressToServerPath();
                    return;
                }
                const seo = clientListingSeo();
                const url = shareUrlFromState();
                applyPageSeo({ ...seo, url });
                try {
                    const cur = new URLSearchParams(window.location.search);
                    if (cur.get('claim') === '1') return;
                    const parsed = new URL(url, window.location.origin);
                    history.replaceState(history.state, '', parsed.pathname + parsed.search);
                } catch (_) {}
            }

            function syncSheetChrome() {
                if (!isMobileLayout()) return;
                const showBack = Boolean(
                    State.selectedLocation ||
                    State.category ||
                    State.subcategory ||
                    State.service ||
                    State.locationSearchQuery
                );
                if (navBackBtn) navBackBtn.style.display = showBack ? 'flex' : 'none';
                updateNavBackButton();
                if (navTitle) navTitle.textContent = sheetHeading();
                const chips = document.getElementById('sheetChipRow');
                if (chips) chips.hidden = Boolean(State.selectedLocation);
                const countEl = document.getElementById('listingCount');
                if (countEl && State.selectedLocation) countEl.hidden = true;
                else if (countEl && countEl.textContent && (State.category || State.service || State.locationSearchQuery)) {
                    countEl.hidden = false;
                }
                const radiusChip = document.getElementById('radiusChip');
                const sortChip = document.getElementById('sortChip');
                if (radiusChip) {
                    radiusChip.textContent = !State.radiusKm
                        ? 'Радіус: усі'
                        : State.radiusKm < 1
                          ? 'Радіус: 500 м'
                          : 'Радіус: ' + String(State.radiusKm).replace('.', ',') + ' км';
                }
                if (sortChip) {
                    const labels = {
                        distance: 'Сортування: відстань',
                        rating: 'Сортування: рейтинг',
                        price: 'Сортування: ціна',
                        alphabet: 'Сортування: алфавіт',
                    };
                    sortChip.textContent = labels[State.sortType] || labels.distance;
                }
                document.querySelectorAll('#radiusMenu [data-radius]').forEach((btn) => {
                    const km = btn.getAttribute('data-radius') ? Number(btn.getAttribute('data-radius')) : 0;
                    btn.classList.toggle('is-active', (km || 0) === (State.radiusKm || 0));
                });
                document.querySelectorAll('#sortMenu [data-sort]').forEach((btn) => {
                    const key = btn.getAttribute('data-sort');
                    btn.hidden = key === 'price' && !State.service;
                    btn.classList.toggle('is-active', key === State.sortType);
                });
            }

            function sheetHeading() {
                if (State.selectedLocation) {
                    const parts = cardHeadingParts(State.selectedLocation);
                    return parts.heading || State.selectedLocation.title || 'Майстер';
                }
                if (State.locationSearchQuery) return 'Результати: ' + State.locationSearchQuery;
                if (State.service) return State.service.name;
                if (State.category && State.subcategory) {
                    const sub = window.masterCatalog?.[State.category]?.subcats?.[State.subcategory];
                    return categoryLabel(sub?.name || State.subcategory);
                }
                if (State.category) {
                    return categoryLabel(window.masterCatalog?.[State.category]?.name || State.category);
                }
                return 'Майстри та ремонт у Києві';
            }

            function syncUI() {
                if (needsCityIndex() && !window.__mapIndexLoaded && !window.__mapIndexPromise) {
                    ensureCityIndex();
                }
                renderCatalogNav();
                applyPageSeoFromState();
                if (isMobileLayout() && navTitle) navTitle.textContent = sheetHeading();
                if (isMobileLayout()) syncSheetChrome();
                renderRecentViewed();
            }

            const FOCUS_PLACES = [
                { key: 'vynohradar', name: 'Виноградар', lat: 50.509, lng: 30.424, zoom: 14 },
                { key: 'obolon', name: 'Оболонь', lat: 50.509, lng: 30.498, zoom: 14 },
                { key: 'podil', name: 'Поділ', lat: 50.467, lng: 30.514, zoom: 15 },
                { key: 'pechersk', name: 'Печерськ', lat: 50.426, lng: 30.543, zoom: 14 },
                { key: 'troieshchyna', name: 'Троєщина', lat: 50.512, lng: 30.596, zoom: 13 },
                { key: 'osokorky', name: 'Осокорки', lat: 50.395, lng: 30.616, zoom: 14 },
                { key: 'pozniaky', name: 'Позняки', lat: 50.398, lng: 30.633, zoom: 14 },
                { key: 'darnytsia', name: 'Дарниця', lat: 50.413, lng: 30.645, zoom: 14 },
                { key: 'holosiiv', name: 'Голосіїв', lat: 50.397, lng: 30.508, zoom: 14 },
                { key: 'teremky', name: 'Теремки', lat: 50.368, lng: 30.454, zoom: 14 },
            ];

            function categorySpriteId(loc) {
                if (loc && loc.cat === 'medical' && getLocSubcats(loc).includes('dentistry')) return 'dentistry';
                if (State.subcategory === 'dentistry' && loc && loc.cat === 'medical') return 'dentistry';
                const byCat = {
                    home: 'home_repair',
                    furniture: 'home_repair',
                    repair: 'repair',
                    auto: 'auto',
                    beauty: 'beauty',
                    medical: 'health',
                    legal: 'legal',
                    education: 'education',
                    pets: 'pets',
                    it: 'it',
                    events: 'events',
                    sport: 'sport',
                    food: 'food',
                    moving: 'moving',
                    rental: 'rental',
                };
                return byCat[loc && loc.cat] || 'home_repair';
            }

            function categorySpriteHtml(loc) {
                const id = categorySpriteId(loc);
                return '<svg class="ux-ico" width="14" height="14" viewBox="0 0 24 24" aria-hidden="true"><use href="#ux-' + id + '"></use></svg>';
            }

            function densityPlanNow() {
                if (!window.MapfixDensity) return null;
                const bounds = map.getBounds();
                let inView = 0;
                (window.mockLocations || []).forEach((loc) => {
                    if (!locationMatchesMapFilter(loc)) return;
                    const lat = Number(loc.lat);
                    const lng = Number(loc.lng);
                    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
                    if (bounds.contains(L.latLng(lat, lng))) inView += 1;
                });
                return window.MapfixDensity.plan({
                    zoom: map.getZoom(),
                    hasCategory: Boolean(State.category || State.subcategory || State.service),
                    inViewCount: inView,
                });
            }

            function densityKey(plan) {
                if (!plan) return '';
                return plan.disableClusteringAtZoom + ':' + plan.maxClusterRadius + ':' + (plan.pins ? 1 : 0);
            }

            function refreshMapDensity() {
                const plan = densityPlanNow();
                const key = densityKey(plan);
                if (!plan || markersLayer._mapfixDensityKey === key) return;
                const prev = fitMarkersOnSync;
                fitMarkersOnSync = false;
                try { syncMapMarkers(); } finally { fitMarkersOnSync = prev; }
            }

            function shortMarkerName(loc) {
                const raw = String(cardHeadingParts(loc).heading || loc.title || 'Майстер')
                    .replace(/\s+/g, ' ')
                    .trim();
                if (raw.length <= 28) return raw;
                const cut = raw.slice(0, 26);
                const space = cut.lastIndexOf(' ');
                return (space > 8 ? cut.slice(0, space) : cut).trim();
            }

            function buildLocationIcon(loc) {
                const selected = State.selectedLocation?.id === loc.id;
                const selectedClass = selected ? ' is-selected' : '';
                if (isMobileLayout() && selected) {
                    const name = shortMarkerName(loc);
                    const width = Math.max(36, Math.round(name.length * 7.2 + 20));
                    const height = 28;
                    return L.divIcon({
                        className: 'mapfix-marker-wrap',
                        html: `<div class="mapfix-marker-name${selectedClass}">${escapeHtml(name)}</div>`,
                        iconSize: [width, height],
                        iconAnchor: [width / 2, height + 56],
                    });
                }
                if (State.service) {
                    const raw = findServicePrice(loc, State.service.name);
                    const price = formatDisplayPrice(raw) || 'уточн.';
                    const width = Math.min(120, Math.max(52, price.length * 7 + 16));
                    return L.divIcon({
                        className: 'mapfix-marker-wrap',
                        html: `<div class="mapfix-marker-price${selectedClass}">${escapeHtml(price)}</div>`,
                        iconSize: [width, 32],
                        iconAnchor: [width / 2, 32],
                    });
                }
                return L.divIcon({
                    className: 'mapfix-marker-wrap',
                    html: `<div class="mapfix-marker-category${selectedClass}${pinDomainClass(loc.cat)}">${categorySpriteHtml(loc)}</div>`,
                    iconSize: [22, 22],
                    iconAnchor: [11, 11],
                });
            }

            function syncMapMarkers() {
                const plan = densityPlanNow();
                if (plan) {
                    markersLayer.options.disableClusteringAtZoom = plan.disableClusteringAtZoom;
                    markersLayer.options.maxClusterRadius = plan.maxClusterRadius;
                    markersLayer._mapfixDensityKey = densityKey(plan);
                }
                markersLayer.clearLayers();
                if (!Array.isArray(window.mockLocations)) window.mockLocations = [];
                window.mockLocations.forEach((loc) => {
                    loc.markerInstance = null;
                });

                resolveServiceFallback();
                const visible = [];
                const batch = [];
                window.mockLocations.forEach((loc) => {
                    if (!locationMatchesMapFilter(loc)) return;
                    if (!Number.isFinite(Number(loc.lat)) || !Number.isFinite(Number(loc.lng))) return;

                    loc.markerInstance = L.marker([loc.lat, loc.lng], {
                        icon: buildLocationIcon(loc),
                    });
                    loc.markerInstance.on('click', (e) => {
                        L.DomEvent.stopPropagation(e);
                        suppressMapClose = true;
                        setTimeout(() => { suppressMapClose = false; }, 0);
                        try { markersLayer.unspiderfy(); } catch (_) {}
                        trackLocationClick(loc.id, 'map_focus');
                        openMasterDetail(loc.id, {
                            fromMarker: true,
                            mode: 'dive',
                        });
                    });
                    loc.markerInstance.on('dblclick', (e) => {
                        L.DomEvent.stopPropagation(e);
                        L.DomEvent.preventDefault(e);
                        openMasterDetail(loc.id, { mode: 'dive', forceMode: true, fromMarker: true });
                    });
                    batch.push(loc.markerInstance);
                    visible.push(loc);
                });

                if (batch.length) markersLayer.addLayers(batch);
                highlightSelectedMarker(State.selectedLocation?.id);

                const shouldFit =
                    fitMarkersOnSync &&
                    !State.nearMe &&
                    !State.searchBounds &&
                    !State.focusPlace &&
                    (State.service ||
                    State.subcategory ||
                    State.category ||
                    State.locationSearchQuery);
                if (shouldFit && visible.length > 0) {
                    const bounds = L.latLngBounds(visible.map((l) => [l.lat, l.lng]));
                    map.fitBounds(bounds, { padding: [60, 60], maxZoom: 13 });
                }
                updateListingCount(visible.length);
                try { window.dispatchEvent(new CustomEvent('mapfix-locations')); } catch (_) {}
            }

            function placesWordUa(count) {
                const n = Math.abs(Number(count) || 0);
                const mod100 = n % 100;
                const mod10 = n % 10;
                if (mod100 > 10 && mod100 < 20) return 'місць';
                if (mod10 === 1) return 'місце';
                if (mod10 >= 2 && mod10 <= 4) return 'місця';
                return 'місць';
            }

            function updateListingCount(markerCount) {
                const el = document.getElementById('listingCount');
                if (!el) return;
                const area = MAPFIX_AREAS[State.area];
                if (State.selectedLocation || (!State.category && !State.locationSearchQuery && !State.service)) {
                    el.hidden = true;
                    el.textContent = '';
                    return;
                }
                const n = Number(markerCount) || 0;
                el.hidden = false;
                el.textContent = area
                    ? `Майстри поруч (${n}) · ${area.name}`
                    : `Майстри поруч (${n})`;
            }

            function openPopupForLocation(loc) {
                if (!loc?.markerInstance) return;
                const dist = Number.isFinite(loc.currentDistance)
                    ? loc.currentDistance.toFixed(1)
                    : calculateDistance(
                          State.userCoords.lat,
                          State.userCoords.lng,
                          loc.lat,
                          loc.lng
                      ).toFixed(1);
                const content = `<div style="font-family: sans-serif; width: 160px;"><div style="font-weight:800; font-size:12px;">${escapeHtml(loc.title)}</div><div style="font-size:11px; color:var(--primary); font-weight:700; margin-top:2px;">📍 Відстань: ${dist} км</div></div>`;
                loc.markerInstance.bindPopup(content);
                markersLayer.zoomToShowLayer(loc.markerInstance, () => {
                    loc.markerInstance.openPopup();
                });
            }

            function resetToHome(opts = {}) {
                seoListingTouched = true;
                const keepSearch = Boolean(opts.keepSearch);
                const searchField = document.getElementById('searchInput');
                if (!keepSearch) {
                    State.locationSearchQuery = '';
                    if (searchField) searchField.value = '';
                }
                State.category = null;
                State.subcategory = null;
                State.service = null;
                State.selectedLocation = null;
                State.detailMode = null;
                State.area = null;
                State.aiSuggestions = [];
                State.onlyOpen = false;
                State.onlyPhone = false;
                State.onlyPrice = false;
                State.onlyRated = false;
                setNearMeMode(false);
                const onlyOpenCheckbox = document.getElementById('onlyOpenCheckbox');
                if (onlyOpenCheckbox) onlyOpenCheckbox.checked = false;
                ['onlyPhoneCheckbox', 'onlyPriceCheckbox', 'onlyRatedCheckbox'].forEach((id) => {
                    const el = document.getElementById(id);
                    if (el) el.checked = false;
                });
                closeMasterDetail();
                revealMobileSheet('peek');
                collapseBottomSheet();
                if (isMobileLayout()) commitSheetNavigation();
                syncUI();
            }

            function handleL1Click(catId) {
                seoListingTouched = true;
                // Повторний тап по активній категорії — зняти вибір і показати всі на карті
                if (State.category === catId) {
                    resetToHome();
                    return;
                }
                trackCatalogClick({ type: 'category', categoryKey: catId });
                State.locationSearchQuery = '';
                const searchField = document.getElementById('searchInput');
                if (searchField) searchField.value = '';
                State.aiSuggestions = [];
                State.category = catId;
                State.subcategory = null;
                State.service = null;
                State.selectedLocation = null;
                State.detailMode = null;
                closeMasterDetail();
                revealMobileSheet('half');
                commitSheetNavigation();
                syncUI();
            }

            function handleL2Click(subId) {
                seoListingTouched = true;
                trackCatalogClick({
                    type: 'subcategory',
                    categoryKey: State.category,
                    subcategoryKey: subId,
                });
                State.subcategory = subId;
                State.service = null;
                State.selectedLocation = null;
                revealMobileSheet('half');
                commitSheetNavigation();
                syncUI();
            }

            let catalogServiceLog = false;
            function handleL3Click(srv) {
                seoListingTouched = true;
                trackCatalogClick({
                    type: 'service',
                    categoryKey: State.category,
                    subcategoryKey: State.subcategory,
                    serviceName: srv.name,
                });
                State.service = { name: srv.name, price: srv.price };
                State.serviceFallback = null;
                State.selectedLocation = null;
                revealMobileSheet('full');
                commitSheetNavigation();
                catalogServiceLog = true;
                try {
                    syncUI();
                } finally {
                    catalogServiceLog = false;
                }
            }

            function isActiveSuggestion(s) {
                if (!s?.category || State.category !== s.category) return false;
                if ((s.subcategory || null) !== (State.subcategory || null)) return false;
                const srv = State.service?.name || null;
                return (s.service || null) === srv;
            }

            function renderAiSuggestionsInto(container) {
                if (!container || !State.aiSuggestions?.length) return;
                const wrap = document.createElement('div');
                wrap.className = 'ai-suggestions';
                const title = document.createElement('div');
                title.className = 'ai-suggestions-title';
                title.textContent = 'Gemini: релевантні варіанти';
                wrap.appendChild(title);

                State.aiSuggestions.forEach((s) => {
                    const btn = document.createElement('button');
                    btn.type = 'button';
                    btn.className = 'ai-suggestion-chip' + (isActiveSuggestion(s) ? ' active' : '');
                    const typeLabel =
                        s.type === 'service' ? 'Послуга' : s.type === 'subcategory' ? 'Підкатегорія' : 'Категорія';
                    btn.innerHTML = `
                        <span class="ai-suggestion-type">${typeLabel}</span>
                        <span class="ai-suggestion-label">${escapeHtml(s.label || s.service || s.subcategory || s.category || '')}</span>`;
                    btn.addEventListener('click', () => applyCatalogSearchFilter(s, { keepSuggestions: true }));
                    wrap.appendChild(btn);
                });
                container.prepend(wrap);
            }

            function applyCatalogSearchFilter(result, opts = {}) {
                moreOpen = false;
                moreGroup = null;
                seoListingTouched = true;
                const { category, subcategory, service } = result || {};
                if (!category || !window.masterCatalog[category]) {
                    throw new Error('Категорію не знайдено в каталозі');
                }

                if (!opts.keepSuggestions) {
                    // keep existing suggestions unless explicitly replaced by caller
                }

                State.locationSearchQuery = '';
                State.category = category;
                State.subcategory = subcategory || null;
                State.service = null;
                State.selectedLocation = null;
                State.detailMode = null;

                State.searchNote = result?.note || '';
                if (service && State.subcategory) {
                    const items = window.masterCatalog[category]?.subcats?.[State.subcategory]?.items || [];
                    const srv = items.find((i) => i.name === service);
                    if (srv) State.service = { name: srv.name, price: srv.price };
                }
                if (!State.service && result?.relaxedService && State.subcategory) {
                    State.service = { name: result.relaxedService, price: '' };
                }
                if (opts.relaxEmptyService && State.service && !result?.relaxedService) {
                    const priced = (window.mockLocations || []).some((loc) => locationOffersService(loc, State.service.name));
                    if (!priced) {
                        State.searchNote = State.searchNote || SERVICE_FALLBACK_NOTE;
                        State.serviceFallback = 'branch';
                    }
                }

                closeMasterDetail();
                revealMobileSheet(State.service ? 'full' : 'half');
                commitSheetNavigation();
                syncUI();
            }

            function applyVoiceSearchFilter(result) {
                applyCatalogSearchFilter(result);
            }

            /* ---- Голосовий пошук (Web Speech API + /api/search-ai) ---- */
            const voiceSearchBtn = document.getElementById('voiceSearchBtn');
            const voiceStatus = document.getElementById('voiceStatus');
            const voiceStatusText = document.getElementById('voiceStatusText');
            const searchInput = document.getElementById('searchInput');
            const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
            let voiceRecognition = null;
            let voiceBusy = false;

            function setVoiceUI(mode, text) {
                const shell = document.getElementById('app-shell');
                voiceSearchBtn.classList.remove('listening', 'processing');
                if (mode === 'listening') {
                    voiceSearchBtn.classList.add('listening');
                    voiceStatus.classList.remove('hidden');
                    voiceStatusText.textContent = text || 'Слухаю...';
                    shell?.classList.add('voice-status-open');
                } else if (mode === 'processing') {
                    voiceSearchBtn.classList.add('processing');
                    voiceStatus.classList.remove('hidden');
                    voiceStatusText.textContent = text || 'Аналізую запит...';
                    shell?.classList.add('voice-status-open');
                } else {
                    voiceStatus.classList.add('hidden');
                    shell?.classList.remove('voice-status-open');
                }
            }

            function applyDetectedArea(areaKey) {
                const area = resolveMapArea(areaKey);
                if (area) applyMapArea(area);
                return area;
            }

            function searchRouter(data) {
                const router = String(data?.router || '').toLowerCase();
                if (router === 'local' || router === 'gemini' || router === 'cache') return router;
                return data?.source === 'gemini' ? 'gemini' : 'local';
            }

            function loadPhraseDict() {
                if (window.MapfixPhrase) return Promise.resolve(window.MapfixPhrase);
                if (!loadPhraseDict.promise) {
                    loadPhraseDict.promise = new Promise((resolve, reject) => {
                        const script = document.createElement('script');
                        script.src = '/js/phrase-dict.js?v=2';
                        script.onload = () => resolve(window.MapfixPhrase);
                        script.onerror = () => reject(new Error('phrase'));
                        document.head.appendChild(script);
                    });
                }
                return loadPhraseDict.promise;
            }

            function applyPhraseHit(hit) {
                if (!hit) return false;
                State.locationSearchQuery = '';
                State.service = null;
                State.selectedLocation = null;
                State.aiSuggestions = [];
                const searchField = document.getElementById('searchInput');
                if (hit.area) applyDetectedArea(hit.area);
                else if (hit.place) {
                    const place = FOCUS_PLACES.find((row) => row.key === hit.place);
                    if (place) {
                        State.area = null;
                        State.searchBounds = null;
                        State.focusPlace = place;
                        State.focusKey = place.key;
                        State.viewLock = 'place';
                        map.setView([place.lat, place.lng], place.zoom || 14, { animate: true });
                    }
                }
                if (hit.cat) {
                    State.category = hit.cat;
                    State.subcategory = hit.sub || null;
                }
                closeMasterDetail();
                revealMobileSheet('half');
                commitSheetNavigation();
                syncUI();
                return true;
            }

            async function applyPhraseSearch(transcript) {
                let dict = null;
                try { dict = await loadPhraseDict(); } catch (_) { return false; }
                const hit = dict && dict.resolve ? dict.resolve(transcript) : null;
                if (!hit) return false;
                applyPhraseHit(hit);
                logAnalyticsSearch(transcript, 'map', countVisibleMatches(), {
                    subcategory: State.subcategory || undefined,
                    area: State.area || hit.place || undefined,
                    router: 'local',
                    engine: 'catalog',
                });
                const label = hit.label || 'Знайдено';
                setVoiceUI('listening', label);
                setTimeout(() => setVoiceUI('idle'), 1800);
                try { window.dispatchEvent(new CustomEvent('mapfix-phrase')); } catch (_) {}
                return true;
            }

            async function runAiSearch(transcript) {
                searchInput.value = transcript;
                hideSearchSuggest();
                setVoiceUI('processing', 'Шукаю...');
                if (await applyPhraseSearch(transcript)) return;
                setVoiceUI('processing', 'Gemini аналізує запит...');
                // District is removed before /api/search-ai. Enter/submit only — not per keystroke.
                const detected = window.MapfixSearchArea && typeof window.MapfixSearchArea.extractSearchArea === 'function'
                    ? window.MapfixSearchArea.extractSearchArea(transcript)
                    : { area: null, rest: transcript };

                if (detected.area && !String(detected.rest || '').trim()) {
                    applyDetectedArea(detected.area);
                    State.locationSearchQuery = '';
                    State.category = null;
                    State.subcategory = null;
                    State.service = null;
                    State.aiSuggestions = [];
                    State.selectedLocation = null;
                    closeMasterDetail();
                    revealMobileSheet('half');
                    commitSheetNavigation();
                    syncUI();
                    logAnalyticsSearch(transcript, 'ai', countVisibleMatches(), {
                        area: State.area,
                        router: 'local',
                        engine: 'catalog',
                    });
                    const areaName = areaPlaceName() || detected.area;
                    setVoiceUI('listening', 'Район: ' + areaName);
                    setTimeout(() => setVoiceUI('idle'), 1800);
                    return;
                }

                const searchText = String(detected.rest || '').trim() || transcript;
                const res = await fetch('/api/search-ai', {
                    method: 'POST',
                    credentials: 'same-origin',
                    cache: 'no-store',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(Object.assign(
                        { text: searchText, deferSearchLog: typeof window.MapfixAnalytics?.search === 'function' },
                        analyticsBody()
                    )),
                });
                const data = await res.json();
                if (!res.ok) throw new Error(data.error || 'Помилка AI-пошуку');

                if (detected.area) applyDetectedArea(detected.area);
                else if (data.area) applyDetectedArea(data.area);

                State.aiSuggestions = Array.isArray(data.suggestions) ? data.suggestions : [];

                if (data.category) {
                    applyCatalogSearchFilter(data, { keepSuggestions: true, relaxEmptyService: true });
                    logAnalyticsSearch(transcript, 'ai', countVisibleMatches(), {
                        service: State.service?.name || undefined,
                        subcategory: State.subcategory || undefined,
                        area: State.area || undefined,
                        router: searchRouter(data),
                        engine: data.source === 'gemini' ? 'gemini' : 'catalog',
                    });
                    const top = State.aiSuggestions[0];
                    const label = top?.label || State.service?.name || data.service || data.subcategory || data.category;
                    const src = data.source === 'gemini' ? 'Gemini' : 'каталог';
                    setVoiceUI('listening', `${src}: ${label}`);
                    setTimeout(() => setVoiceUI('idle'), 2200);
                    return;
                }

                if (data.areaOnly || detected.area || data.area) {
                    State.locationSearchQuery = '';
                    State.category = null;
                    State.subcategory = null;
                    State.service = null;
                    State.selectedLocation = null;
                    closeMasterDetail();
                    syncUI();
                    logAnalyticsSearch(transcript, 'ai', countVisibleMatches(), {
                        area: State.area || data.area || undefined,
                        router: searchRouter(data),
                        engine: data.source === 'gemini' ? 'gemini' : 'catalog',
                    });
                    setVoiceUI('listening', 'Район: ' + (areaPlaceName() || data.area || ''));
                    setTimeout(() => setVoiceUI('idle'), 1800);
                    return;
                }

                // Якщо каталог не визначено — показуємо текстові збіги локацій
                const directMatches = getLocationSearchResults(transcript);
                State.locationSearchQuery = transcript;
                State.category = null;
                State.subcategory = null;
                State.service = null;
                State.selectedLocation = null;
                closeMasterDetail();
                syncUI();
                setVoiceUI(
                    'listening',
                    directMatches.length ? `Знайдено місць: ${directMatches.length}` : 'Нічого не знайдено'
                );
                setTimeout(() => setVoiceUI('idle'), 1800);
            }

            let mapToastTimer = null;

            function showMapToast(message) {
                const text = String(message || '').trim();
                if (!text) return;
                let toast = document.getElementById('mapToast');
                if (!toast) {
                    toast = document.createElement('div');
                    toast.id = 'mapToast';
                    toast.className = 'map-toast';
                    toast.setAttribute('role', 'status');
                    document.body.appendChild(toast);
                }
                toast.textContent = text;
                toast.hidden = false;
                clearTimeout(mapToastTimer);
                mapToastTimer = setTimeout(() => {
                    toast.hidden = true;
                }, 6500);
            }

            function voiceErrorMessage(code) {
                const error = String(code || '');
                if (error === 'not-allowed' || error === 'service-not-allowed') {
                    return 'Немає доступу до мікрофона. Дозвольте мікрофон у налаштуваннях сайту в браузері. Якщо MapFix відкрито з месенджера, відкрийте сайт у Chrome.';
                }
                if (error === 'audio-capture') {
                    return 'Не вдалося увімкнути мікрофон. Перевірте, чи він не зайнятий іншою програмою.';
                }
                if (error === 'no-speech') {
                    return 'Не почув запит. Спробуйте ще раз.';
                }
                if (error === 'network') {
                    return 'Немає мережі для голосового пошуку. Перевірте з’єднання.';
                }
                if (error === 'unsupported') {
                    return 'Голосовий пошук не підтримується в цьому браузері. Спробуйте Chrome.';
                }
                return 'Не вдалося розпізнати голос. Спробуйте ще раз.';
            }

            function captureVoice({ silent } = {}) {
                if (voiceBusy) return Promise.reject(new Error('busy'));
                if (!SpeechRecognition) {
                    if (!silent) showMapToast(voiceErrorMessage('unsupported'));
                    return Promise.reject(new Error('unsupported'));
                }
                return new Promise((resolve, reject) => {
                    voiceRecognition = new SpeechRecognition();
                    voiceRecognition.lang = 'uk-UA';
                    voiceRecognition.interimResults = false;
                    voiceRecognition.maxAlternatives = 1;
                    voiceRecognition.continuous = false;
                    voiceBusy = true;
                    let gotVoiceResult = false;
                    setVoiceUI('listening', 'Слухаю...');
                    voiceRecognition.onresult = (event) => {
                        gotVoiceResult = true;
                        const transcript = event.results[0][0].transcript.trim();
                        voiceBusy = false;
                        setVoiceUI('idle');
                        if (!transcript) reject(new Error('empty'));
                        else resolve(transcript);
                    };
                    voiceRecognition.onerror = (event) => {
                        voiceBusy = false;
                        setVoiceUI('idle');
                        if (!silent && event.error !== 'aborted') {
                            showMapToast(voiceErrorMessage(event.error));
                        }
                        reject(new Error(event.error || 'voice'));
                    };
                    voiceRecognition.onend = () => {
                        if (!gotVoiceResult && voiceBusy) {
                            voiceBusy = false;
                            setVoiceUI('idle');
                            reject(new Error('empty'));
                        }
                    };
                    try {
                        voiceRecognition.start();
                    } catch (err) {
                        voiceBusy = false;
                        setVoiceUI('idle');
                        if (!silent) showMapToast('Не вдалося запустити мікрофон. Спробуйте ще раз.');
                        reject(err);
                    }
                });
            }

            function startVoiceSearch() {
                captureVoice()
                    .then((transcript) => runAiSearch(transcript))
                    .catch(() => {});
            }

            voiceSearchBtn.addEventListener('click', startVoiceSearch);

            searchInput.addEventListener('keydown', async (e) => {
                if (e.key !== 'Enter') return;
                e.preventDefault();
                const text = searchInput.value.trim();
                if (!text || voiceBusy) return;
                voiceBusy = true;
                try {
                    await runAiSearch(text);
                } catch (err) {
                    alert(err.message);
                    setVoiceUI('idle');
                } finally {
                    voiceBusy = false;
                }
            });

            let searchSuggestTimer = null;

            function hideSearchSuggest() {
                const box = document.getElementById('searchSuggest');
                if (!box) return;
                box.hidden = true;
                box.innerHTML = '';
                box.style.removeProperty('max-height');
                document.getElementById('app-shell')?.classList.remove('search-suggest-open');
                searchInput.setAttribute('aria-expanded', 'false');
            }

            function syncSearchSuggestViewport() {
                const box = document.getElementById('searchSuggest');
                const shell = document.getElementById('app-shell');
                if (!box || box.hidden || !isMobileLayout()) {
                    shell?.classList.remove('search-suggest-open');
                    if (box) box.style.removeProperty('max-height');
                    return;
                }
                shell?.classList.add('search-suggest-open');
                const vv = window.visualViewport;
                const top = box.getBoundingClientRect().top;
                const bottom = vv ? vv.offsetTop + vv.height : window.innerHeight;
                const max = Math.max(120, Math.floor(bottom - top - 10));
                box.style.maxHeight = max + 'px';
            }

            function collectSearchSuggestions(query) {
                const q = normalizeLocationSearch(query);
                if (q.length < 2) return [];
                const catalog = window.masterCatalog || {};
                const cats = [];
                const subs = [];
                const locs = [];
                Object.entries(catalog).forEach(([catKey, cat]) => {
                    const name = categoryLabel(cat?.name || catKey);
                    if (normalizeLocationSearch(name).includes(q)) {
                        cats.push({ kind: 'category', label: name, cat: catKey });
                    }
                    Object.entries(cat?.subcats || {}).forEach(([subKey, sub]) => {
                        const subName = categoryLabel(sub?.name || subKey);
                        const hay = normalizeLocationSearch([subName, subKey, ...(sub?.tags || [])].join(' '));
                        if (catalogSubIsDiscreet(sub, catKey, subKey)) {
                            const specific = normalizeLocationSearch([subName, ...(sub?.tags || [])].join(' '));
                            if (!specific.includes(q) || q === 'масаж' || q === 'массаж' || q === 'massage') return;
                        }
                        if (hay.includes(q)) {
                            subs.push({
                                kind: 'subcategory',
                                label: subName,
                                cat: catKey,
                                sub: subKey,
                                meta: name,
                            });
                        }
                    });
                });
                (window.mockLocations || []).forEach((loc) => {
                    const title = String(loc.title || '').trim();
                    if (!title) return;
                    if (locationIsDiscreet(loc) && !searchQueryLooksForDiscreet(q)) return;
                    const hay = normalizeLocationSearch([
                        title,
                        loc.address,
                        locationOffersDiscreetService(loc) ? 'Еротичний масаж' : '',
                    ].filter(Boolean).join(' '));
                    if (hay.includes(q)) {
                        locs.push({
                            kind: 'location',
                            label: title,
                            id: loc.id,
                            meta: String(loc.address || '').trim(),
                        });
                    }
                });
                const rank = (label) => {
                    const n = normalizeLocationSearch(label);
                    if (n.startsWith(q)) return 0;
                    if (n.split(' ').some((word) => word.startsWith(q))) return 1;
                    return 2;
                };
                const byRank = (a, b) => rank(a.label) - rank(b.label) || a.label.localeCompare(b.label, 'uk');
                cats.sort(byRank);
                subs.sort(byRank);
                locs.sort(byRank);
                return [...cats.slice(0, 3), ...subs.slice(0, 3), ...locs.slice(0, 4)].slice(0, 8);
            }

            function applySearchSuggest(item) {
                hideSearchSuggest();
                if (!item) return;
                if (item.kind === 'map') {
                    logAnalyticsSearch(item.query, 'map', getLocationSearchResults(item.query).length);
                    State.locationSearchQuery = item.query;
                    State.category = null;
                    State.subcategory = null;
                    State.service = null;
                    State.aiSuggestions = [];
                    State.selectedLocation = null;
                    closeMasterDetail();
                    revealMobileSheet('half');
                    commitSheetNavigation();
                    syncUI();
                    return;
                }
                if (item.kind === 'location') {
                    logAnalyticsSearch(item.label, 'suggest', 1);
                    searchInput.value = item.label;
                    openMasterDetail(item.id, { mode: 'dive', forceMode: true });
                    return;
                }
                logAnalyticsSearch(item.label, 'suggest', countCatalogMatches(item.cat, item.sub || null, null));
                searchInput.value = item.label;
                applyCatalogSearchFilter(
                    { category: item.cat, subcategory: item.sub || null },
                    { keepSuggestions: false }
                );
                State.aiSuggestions = [];
            }

            function renderSearchSuggest(items, query) {
                const box = document.getElementById('searchSuggest');
                if (!box) return;
                const kindLabel = {
                    category: 'Категорія',
                    subcategory: 'Підкатегорія',
                    location: 'Заклад',
                };
                box.innerHTML = '';
                items.forEach((item) => {
                    const btn = document.createElement('button');
                    btn.type = 'button';
                    btn.className = 'search-suggest-item';
                    btn.setAttribute('role', 'option');
                    btn.title = item.label;
                    btn.innerHTML = `
                        <span class="search-suggest-kind">${kindLabel[item.kind] || ''}</span>
                        <span class="search-suggest-label"></span>
                        ${item.meta ? '<span class="search-suggest-meta"></span>' : ''}`;
                    btn.querySelector('.search-suggest-label').textContent = item.label;
                    if (item.meta) btn.querySelector('.search-suggest-meta').textContent = item.meta;
                    btn.addEventListener('mousedown', (e) => {
                        e.preventDefault();
                        applySearchSuggest(item);
                    });
                    box.appendChild(btn);
                });
                if (query) {
                    const show = document.createElement('button');
                    show.type = 'button';
                    show.className = 'search-suggest-item is-map';
                    show.setAttribute('role', 'option');
                    show.innerHTML = `
                        <span class="search-suggest-kind">На мапі</span>
                        <span class="search-suggest-label"></span>`;
                    show.querySelector('.search-suggest-label').textContent = `Показати «${query}» на мапі`;
                    show.addEventListener('mousedown', (e) => {
                        e.preventDefault();
                        applySearchSuggest({ kind: 'map', query });
                    });
                    box.appendChild(show);
                }
                box.hidden = false;
                searchInput.setAttribute('aria-expanded', 'true');
                syncSearchSuggestViewport();
            }

            searchInput.addEventListener('input', () => {
                const text = searchInput.value.trim();
                if (!text && State.locationSearchQuery) {
                    State.locationSearchQuery = '';
                    syncUI();
                }
                clearTimeout(searchSuggestTimer);
                if (text.length < 2) {
                    hideSearchSuggest();
                    return;
                }
                searchSuggestTimer = setTimeout(() => {
                    if (searchInput.value.trim() !== text) return;
                    renderSearchSuggest(collectSearchSuggestions(text), text);
                }, 200);
            });

            searchInput.addEventListener('blur', () => {
                setTimeout(hideSearchSuggest, 180);
            });

            searchInput.addEventListener('keydown', (e) => {
                if (e.key === 'Escape') hideSearchSuggest();
            });

            const sheetHandle = document.getElementById('sheetHandle');
            let sheetDragStartY = 0;
            let sheetDragging = false;

            sheetHandle.addEventListener('click', () => {
                if (suppressSheetClick) {
                    suppressSheetClick = false;
                    return;
                }
                if (!isMobileLayout() || sheetDragging) return;
                if (window.__mapfixCycleSheet) {
                    window.__mapfixCycleSheet();
                    return;
                }
                raiseSheetLevel();
            });

            sheetHandle.addEventListener('keydown', (e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    raiseSheetLevel();
                }
            });

            sheetHandle.addEventListener('touchstart', (e) => {
                if (window.__mapfixSheetReady || !isMobileLayout()) return;
                sheetDragging = false;
                sheetDragStartY = e.touches[0].clientY;
            }, { passive: true });

            sheetHandle.addEventListener('touchmove', (e) => {
                if (window.__mapfixSheetReady || !isMobileLayout()) return;
                const dy = e.touches[0].clientY - sheetDragStartY;
                if (Math.abs(dy) >= SHEET_DRAG_THRESHOLD) sheetDragging = true;
            }, { passive: true });

            function endListSheetTouch(e, cancelled) {
                if (window.__mapfixSheetReady) {
                    resetSheetGestureFlags();
                    return;
                }
                const touch = e.changedTouches && e.changedTouches[0];
                const diff = touch ? touch.clientY - sheetDragStartY : 0;
                const dragged = sheetDragging || Math.abs(diff) >= SHEET_DRAG_THRESHOLD;
                const cardOpen = cardSheetIsOpen();
                resetSheetGestureFlags();
                if (!isMobileLayout() || cancelled || cardOpen || !dragged) {
                    if (dragged) suppressSheetClick = true;
                    return;
                }
                suppressSheetClick = true;
                if (diff < 0) raiseSheetLevel();
                else lowerSheetLevel();
            }

            sheetHandle.addEventListener('touchend', (e) => endListSheetTouch(e, false), { passive: true });
            sheetHandle.addEventListener('touchcancel', (e) => endListSheetTouch(e, true), { passive: true });

            window.addEventListener('resize', () => {
                syncMobileViewport();
                if (!isMobileLayout()) {
                    appShell.classList.remove('sheet-expanded', 'sheet-browse', 'sheet-dive');
                }
                map.invalidateSize();
            });

            (function applyCatalogFromUrl() {
                const landing = parseClientLanding();
                if (landing.area) {
                    const area = resolveMapArea(landing.area);
                    if (area) applyMapArea(area);
                }
                if (!landing.loc && landing.cat && window.masterCatalog?.[landing.cat]) {
                    State.category = landing.cat;
                    if (landing.sub && window.masterCatalog[landing.cat]?.subcats?.[landing.sub]) {
                        State.subcategory = landing.sub;
                    }
                }
            })();

            function applySheetSnapshot(s) {
                State.area = s.area || null;
                State.category = s.category && window.masterCatalog?.[s.category] ? s.category : null;
                State.subcategory = State.category && s.subcategory && window.masterCatalog[State.category]?.subcats?.[s.subcategory]
                    ? s.subcategory
                    : null;
                State.service = s.service && s.service.name ? { name: s.service.name, price: s.service.price } : null;
                State.locationSearchQuery = s.q || '';
                State.aiSuggestions = [];
                const searchField = document.getElementById('searchInput');
                if (searchField) searchField.value = State.locationSearchQuery;
                if (s.area) {
                    const area = resolveMapArea(s.area);
                    if (area) applyMapArea(area);
                }
                skipSheetReveal = true;
                if (s.loc) {
                    openMasterDetail(s.loc, {
                        mode: (s.detailMode === 'preview' && !isMobileLayout()) ? 'preview' : 'dive',
                        forceMode: true,
                        fromHistory: true,
                        keepServerSeo: true,
                    });
                } else if (State.selectedLocation) {
                    closeMasterDetail({ fromHistory: true });
                }
                skipSheetReveal = false;
            }

            window.addEventListener('popstate', (event) => {
                sheetHistoryLock = true;
                seoListingTouched = true;
                const snap = event.state && event.state.mfSheet ? event.state : null;
                if (snap) {
                    applySheetSnapshot(snap);
                    syncUI();
                    sheetHistoryLock = false;
                    return;
                }
                const landing = parseClientLanding();
                State.area = landing.area || null;
                State.category = landing.cat && window.masterCatalog?.[landing.cat] ? landing.cat : null;
                State.subcategory = State.category && landing.sub && window.masterCatalog[State.category]?.subcats?.[landing.sub]
                    ? landing.sub
                    : null;
                State.service = null;
                State.locationSearchQuery = '';
                if (landing.area) {
                    const area = resolveMapArea(landing.area);
                    if (area) applyMapArea(area);
                }
                skipSheetReveal = true;
                if (landing.loc) {
                    openMasterDetail(landing.loc, { mode: 'dive', forceMode: true, fromHistory: true });
                } else if (State.selectedLocation) {
                    closeMasterDetail({ fromHistory: true });
                }
                skipSheetReveal = false;
                syncUI();
                sheetHistoryLock = false;
            });

            initMobileSheet();
            syncUI();
            if (isMobileLayout()) {
                if (State.selectedLocation) revealMobileSheet(State.detailMode === 'preview' ? 'peek' : 'full');
                else if (State.service) revealMobileSheet('full');
                else if (State.category || State.subcategory || State.locationSearchQuery) revealMobileSheet('half');
                else revealMobileSheet('peek');
                ensureSheetHistory();
            }
            setTimeout(() => map.invalidateSize(), 300);

            window.__mapfixRefreshMap = refreshMapData;

            if (window.MapfixDataSync) {
                MapfixDataSync.subscribe(() => {
                    refreshMapData().catch((err) => console.warn('refreshMapData:', err));
                });
            }

            if ('serviceWorker' in navigator) {
                navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).catch(() => {});
            }

            (function initPwaInstall() {
                const DISMISS_KEY = 'mapfix_pwa_banner_dismissed_v1';
                const banner = document.getElementById('pwaInstallBanner');
                const modal = document.getElementById('pwaInstallModal');
                const stepsEl = document.getElementById('pwaInstallSteps');
                const leadEl = document.getElementById('pwaInstallLead');
                const confirmBtn = document.getElementById('pwaInstallConfirm');
                let deferredPrompt = null;

                function isStandalone() {
                    return (
                        window.matchMedia('(display-mode: standalone)').matches ||
                        window.navigator.standalone === true
                    );
                }

                function isIos() {
                    return /iphone|ipad|ipod/i.test(navigator.userAgent) ||
                        (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
                }

                function isAndroid() {
                    return /android/i.test(navigator.userAgent);
                }

                function canShowBanner() {
                    if (isStandalone()) return false;
                    try {
                        if (localStorage.getItem(DISMISS_KEY) === '1') return false;
                    } catch (_) {}
                    return true;
                }

                function hideBanner() {
                    banner?.classList.remove('show');
                }

                function showBanner() {
                    if (!canShowBanner() || !banner) return;
                    banner.classList.add('show');
                }

                function closeModal() {
                    if (!modal) return;
                    modal.classList.remove('show');
                    modal.setAttribute('aria-hidden', 'true');
                }

                function openModal(mode) {
                    if (!modal || !stepsEl || !leadEl || !confirmBtn) return;
                    if (mode === 'native' && deferredPrompt) {
                        leadEl.textContent = 'Натисніть «Встановити» — з’явиться системне вікно Android/Chrome.';
                        stepsEl.innerHTML = '<li>Підтвердіть встановлення Mapfix на телефон</li><li>Іконка з’явиться на головному екрані</li>';
                        confirmBtn.style.display = '';
                        confirmBtn.textContent = 'Встановити';
                    } else if (isIos()) {
                        leadEl.textContent = 'На iPhone Safari сам не пропонує встановлення. Зробіть так:';
                        stepsEl.innerHTML = [
                            '<li>Натисніть кнопку <strong>Поділитися</strong> (□↑) внизу Safari</li>',
                            '<li>Прокрутіть меню й оберіть <strong>«На екран «Додому»»</strong></li>',
                            '<li>Натисніть <strong>Додати</strong> — з’явиться іконка Mapfix</li>',
                        ].join('');
                        confirmBtn.style.display = 'none';
                    } else if (isAndroid()) {
                        leadEl.textContent = 'Якщо системне вікно не з’явилось, додайте вручну в Chrome:';
                        stepsEl.innerHTML = [
                            '<li>Відкрийте меню Chrome <strong>⋮</strong> праворуч угорі</li>',
                            '<li>Оберіть <strong>«Встановити додаток»</strong> або <strong>«Додати на головний екран»</strong></li>',
                            '<li>Підтвердіть — іконка Mapfix з’явиться на екрані</li>',
                        ].join('');
                        confirmBtn.style.display = 'none';
                    } else {
                        leadEl.textContent = 'У браузері відкрийте меню і додайте Mapfix на головний екран / як додаток.';
                        stepsEl.innerHTML = '<li>Chrome / Edge: меню → «Встановити Mapfix» або «Додати на головний екран»</li>';
                        confirmBtn.style.display = 'none';
                    }
                    modal.classList.add('show');
                    modal.setAttribute('aria-hidden', 'false');
                }

                async function promptInstall() {
                    if (isStandalone()) return;
                    if (deferredPrompt) {
                        openModal('native');
                        return;
                    }
                    openModal('manual');
                }

                function syncInstallUi() {
                    const headerBtn = document.getElementById('installAppHeaderBtn');
                    if (headerBtn) headerBtn.classList.toggle('hidden', isStandalone());
                    if (typeof updateHeaderAuthUI === 'function') updateHeaderAuthUI();
                }

                window.MapfixPwa = {
                    isStandalone,
                    promptInstall,
                    refreshMenu: syncInstallUi,
                };

                window.addEventListener('beforeinstallprompt', (e) => {
                    e.preventDefault();
                    deferredPrompt = e;
                    showBanner();
                    syncInstallUi();
                });

                window.addEventListener('appinstalled', () => {
                    window.MapfixAnalytics?.pwa?.('install');
                    deferredPrompt = null;
                    hideBanner();
                    closeModal();
                    try { localStorage.setItem(DISMISS_KEY, '1'); } catch (_) {}
                    syncInstallUi();
                });

                document.getElementById('pwaInstallDismiss')?.addEventListener('click', () => {
                    try { localStorage.setItem(DISMISS_KEY, '1'); } catch (_) {}
                    hideBanner();
                });

                document.getElementById('pwaInstallBannerBtn')?.addEventListener('click', () => {
                    window.MapfixAnalytics?.pwa?.('banner');
                    promptInstall();
                });
                document.getElementById('installAppHeaderBtn')?.addEventListener('click', () => {
                    promptInstall();
                });

                document.getElementById('pwaInstallClose')?.addEventListener('click', closeModal);
                modal?.addEventListener('click', (e) => {
                    if (e.target === modal) closeModal();
                });

                confirmBtn?.addEventListener('click', async () => {
                    if (!deferredPrompt) {
                        closeModal();
                        return;
                    }
                    deferredPrompt.prompt();
                    try { await deferredPrompt.userChoice; } catch (_) {}
                    deferredPrompt = null;
                    hideBanner();
                    closeModal();
                    syncInstallUi();
                });

                syncInstallUi();

                // iOS / browsers without beforeinstallprompt: soft hint after short use
                if (!isStandalone() && canShowBanner() && (isIos() || isAndroid())) {
                    setTimeout(() => {
                        if (!deferredPrompt) showBanner();
                    }, 8000);
                }
            })();

            const SHEET_AREAS = [
                { key: 'kotsiubynske', name: 'Коцюбинське', kind: 'area' },
                { key: 'akademmistechko', name: 'Академмістечко', kind: 'area' },
                { key: 'sviatoshyn', name: 'Святошин', kind: 'area' },
                { key: 'borshchahivka', name: 'Борщагівка', kind: 'area' },
                { key: 'vynohradar', name: 'Виноградар', kind: 'area' },
            ];

            window.MapfixMap = {
                get state() {
                    return {
                        category: State.category,
                        subcategory: State.subcategory,
                        area: State.area,
                        radiusKm: State.radiusKm,
                        focusKey: State.focusKey,
                    };
                },
                groups() {
                    return Array.isArray(window.__mapfixTaxonomy?.groups) ? window.__mapfixTaxonomy.groups : [];
                },
                groupRows,
                count: countMasters,
                select(cat, sub) { handleQuickChip(cat, sub || null); },
                places() {
                    return SHEET_AREAS.concat(FOCUS_PLACES.map((place) => ({
                        key: place.key,
                        name: place.name,
                        kind: 'place',
                    })));
                },
                applyArea(key) {
                    const area = resolveMapArea(key);
                    if (!area) return;
                    State.viewLock = 'area';
                    applyMapArea(area);
                    syncUI();
                },
                applyPlace(key) {
                    const place = FOCUS_PLACES.find((row) => row.key === key);
                    if (!place) return;
                    State.area = null;
                    State.searchBounds = null;
                    State.focusPlace = place;
                    State.focusKey = place.key;
                    State.viewLock = 'place';
                    setNearMeMode(false);
                    map.setView([place.lat, place.lng], place.zoom || 14, { animate: true });
                    syncUI();
                },
                setRadius(km) {
                    const n = Number(km);
                    State.radiusKm = Number.isFinite(n) && n > 0 ? n : null;
                    if (State.nearMe) setNearMeMode(true);
                    syncMapMarkers();
                    syncUI();
                },
                nearMe() {
                    State.viewLock = 'near';
                    State.searchBounds = null;
                    State.focusPlace = null;
                    State.focusKey = '';
                    if (!State.radiusKm) State.radiusKm = 3;
                    State.nearMe = true;
                    locateUser({ center: true, fromButton: true });
                },
                searchHere() {
                    const bounds = map.getBounds();
                    State.searchBounds = {
                        south: bounds.getSouth(),
                        north: bounds.getNorth(),
                        west: bounds.getWest(),
                        east: bounds.getEast(),
                    };
                    State.area = null;
                    State.focusPlace = null;
                    State.focusKey = '';
                    State.viewLock = 'here';
                    setNearMeMode(false);
                    syncMapMarkers();
                    syncUI();
                },
                prefetchPhrase() {
                    return loadPhraseDict().then(() => {
                        try { window.dispatchEvent(new CustomEvent('mapfix-phrase')); } catch (_) {}
                    }).catch(() => {});
                },
                peekPhrase(text) {
                    return window.MapfixPhrase && window.MapfixPhrase.resolve
                        ? window.MapfixPhrase.resolve(text)
                        : null;
                },
                applyPhrase(text) { return applyPhraseSearch(text); },
                voiceSupported: Boolean(SpeechRecognition),
                listenOnce() { return captureVoice({ silent: true }); },
            };

            document.getElementById('uxSearchHere')?.addEventListener('click', () => {
                window.MapfixMap.searchHere();
            });
            document.getElementById('uxViewToggle')?.addEventListener('click', () => {
                const btn = document.getElementById('uxViewToggle');
                const on = btn.getAttribute('aria-pressed') !== 'true';
                btn.setAttribute('aria-pressed', on ? 'true' : 'false');
                btn.textContent = on ? 'Карта' : 'Список';
                revealMobileSheet(on ? 'full' : 'peek');
            });
        });

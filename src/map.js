/**
 * Controlador del mapa Leaflet: teselas nativas claro/oscuro, memoria de vista,
 * renderizado eficiente con caché de iconos, trazado de recorridos y geolocalización.
 */

import {
  delaySeverity,
  distM,
  favKeyOf,
  trainNumber
} from './utils.js';
import { gpsCheck, splitRouteGeometry } from './gps.js';

const TILE_SOURCES = {
  light: {
    urls: [
      'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}',
      'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}'
    ],
    opts: {
      maxZoom: 18,
      maxNativeZoom: 16,
      attribution: '© Esri, HERE, Garmin, © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> · Datos: Renfe (CC BY 4.0)'
    }
  },
  dark: {
    urls: [
      'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}',
      'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}'
    ],
    opts: {
      maxZoom: 18,
      maxNativeZoom: 16,
      attribution: '© Esri, HERE, Garmin, © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> · Datos: Renfe (CC BY 4.0)'
    }
  },
  osm: {
    urls: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
    opts: {
      maxZoom: 18,
      attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> · Datos: Renfe (CC BY 4.0)'
    }
  }
};

export function createMapController({
  cfg,
  store,
  state,
  onOpenStation,
  onSearchClose,
  buildPopupHtml
}) {
  let savedView = null;
  try {
    const raw = JSON.parse(store.get('map_view') || 'null');
    if (raw && typeof raw.lat === 'number' && typeof raw.lng === 'number' && typeof raw.zoom === 'number') {
      savedView = raw;
    }
  } catch {
    savedView = null;
  }

  const defZone = cfg.zones[state.zone] || cfg.zones[cfg.defaultZone] || cfg.zones.asturias || cfg.zones.espana;
  const initCenter = savedView ? [savedView.lat, savedView.lng] : defZone.center;
  const initZoom = savedView ? savedView.zoom : defZone.zoom;

  const map = L.map('map', { zoomControl: false }).setView(initCenter, initZoom);
  const tileGroup = L.layerGroup().addTo(map);
  let usingOsmFallback = false;
  let tileErrors = 0;
  let currentResolvedTheme = 'light';

  function mountTiles(resolvedTheme) {
    currentResolvedTheme = resolvedTheme;
    const key = usingOsmFallback ? 'osm' : (resolvedTheme === 'dark' ? 'dark' : 'light');
    const src = TILE_SOURCES[key];
    tileGroup.clearLayers();
    tileErrors = 0;

    src.urls.forEach((url, idx) => {
      const layer = L.tileLayer(url, idx === 0 ? src.opts : { maxZoom: src.opts.maxZoom, maxNativeZoom: src.opts.maxNativeZoom });
      if (idx === 0) {
        layer.on('tileload', () => { tileErrors = 0; });
        layer.on('tileerror', () => {
          tileErrors++;
          if (!usingOsmFallback && tileErrors >= 6) {
            usingOsmFallback = true;
            mountTiles(currentResolvedTheme);
          }
        });
      }
      tileGroup.addLayer(layer);
    });

    const mapEl = document.getElementById('map');
    if (mapEl) mapEl.classList.toggle('osm-dark', usingOsmFallback && resolvedTheme === 'dark');
  }

  const layers = { ld: L.layerGroup().addTo(map), cer: L.layerGroup().addTo(map) };
  const markers = { ld: new Map(), cer: new Map() };
  const routeLayer = L.layerGroup().addTo(map);
  const userLocationLayer = L.layerGroup().addTo(map);
  const canvas = L.canvas({ padding: 0.3 });
  const stationLayer = L.layerGroup();

  const entityOf = new Map();
  const byFav = new Map();
  const byTrip = new Map();

  let routeBounds = null;
  let keepRoute = false;

  function syncZoom() {
    const z = map.getZoom();
    const el = document.getElementById('map');
    if (el) {
      el.classList.toggle('zoomed-out', z < 9);
      el.classList.toggle('far', z < 8);
      el.classList.toggle('calm', z < 10);
    }
    if (z >= 11) {
      if (!map.hasLayer(stationLayer)) map.addLayer(stationLayer);
    } else if (map.hasLayer(stationLayer)) {
      map.removeLayer(stationLayer);
    }
  }
  map.on('zoomend', syncZoom);
  syncZoom();

  let saveT;
  map.on('moveend', () => {
    clearTimeout(saveT);
    saveT = setTimeout(() => {
      const c = map.getCenter();
      store.set('map_view', JSON.stringify({
        lat: Number(c.lat.toFixed(4)),
        lng: Number(c.lng.toFixed(4)),
        zoom: map.getZoom()
      }));
    }, 350);
  });

  map.on('click', () => {
    keepRoute = false;
    routeLayer.clearLayers();
    onSearchClose?.();
  });
  map.on('dragstart', () => {
    onSearchClose?.();
  });

  function buildStations() {
    stationLayer.clearLayers();
    const ids = state.VJ?.conSalidas || [];
    for (const id of ids) {
      const s = state.stInfo(id);
      if (!s || s[1] == null) continue;
      L.circleMarker([s[1], s[2]], {
        renderer: canvas,
        radius: 5,
        weight: 2,
        color: '#1b2028',
        fillColor: '#fff',
        fillOpacity: 1
      })
        .bindTooltip(s[0], { className: 'stn', direction: 'top', offset: [0, -4] })
        .on('click', () => onOpenStation?.(id))
        .addTo(stationLayer);
    }
  }

  function computeIconSpec(key, e, hit, isEst, isStale) {
    const stopped = e.vehicle.currentStatus === 'STOPPED_AT';
    const d = state.delayOf(e, key);
    const mins = d ? Math.round((d.delay || 0) / 60) : 0;
    const sev = delaySeverity(d);
    const fav = state.isFav(favKeyOf(e, key));
    const iconKey = `${key}|${stopped ? 1 : 0}|${mins}|${sev || ''}|${hit ? 1 : 0}|${fav ? 1 : 0}|${isEst ? 1 : 0}|${isStale ? 1 : 0}`;
    return { stopped, mins, sev, fav, iconKey };
  }

  function makeIcon(key, spec, hit, isEst, isStale) {
    const { stopped, mins, sev, fav } = spec;
    let late = '';
    if (sev === 'cancelled') {
      late = '<span class="late bad">✕</span>';
    } else if (mins >= 3) {
      const cls = mins >= 15 ? ' bad' : mins >= 5 ? '' : ' minor';
      late = `<span class="late${cls}">+${mins}′</span>`;
    }
    return L.divIcon({
      className: '',
      iconSize: [0, 0],
      html:
        `<div class="tm ${key} ${stopped ? 'stopped' : 'moving'}` +
        `${hit ? ' hit' : ''}${fav ? ' fav' : ''}${isEst ? ' estimated' : ''}${isStale ? ' stale' : ''}">` +
        `<div class="dot"></div>${fav ? '<span class="star">★</span>' : ''}${late}</div>`
    });
  }

  function updateMarkerIcon(m, key, e, hit, isEst, isStale) {
    const spec = computeIconSpec(key, e, hit, isEst, isStale);
    if (m._iconKey !== spec.iconKey) {
      m._iconKey = spec.iconKey;
      m.setIcon(makeIcon(key, spec, hit, isEst, isStale));
    }
  }

  function renderFeed(key, data) {
    const seen = new Set();
    for (const e of data.entity || []) {
      const p = e.vehicle?.position;
      if (!p || !p.latitude) continue;
      seen.add(e.id);
      let m = markers[key].get(e.id);
      if (!m) {
        const hit = false;
        const spec = computeIconSpec(key, e, hit, false, false);
        m = L.marker([p.latitude, p.longitude], {
          icon: makeIcon(key, spec, hit, false, false),
          riseOnHover: true
        });
        m._key = key;
        m._iconKey = spec.iconKey;
        m.bindPopup(() => buildPopupHtml(entityOf.get(m), key), {
          maxWidth: 310,
          minWidth: 240,
          autoPanPaddingTopLeft: [10, 100],
          autoPanPaddingBottomRight: [10, 200]
        });
        m.on('popupopen', () => showRoute(m));
        m.on('popupclose', () => {
          if (!keepRoute) routeLayer.clearLayers();
        });
        markers[key].set(e.id, m);
        layers[key].addLayer(m);
        m._track = { lat: p.latitude, lon: p.longitude, firstSeen: Date.now(), lastMove: null };
      } else {
        const t = m._track;
        if (distM(t.lat, t.lon, p.latitude, p.longitude) > (cfg.gps?.moveThresholdM ?? 30)) {
          t.lat = p.latitude;
          t.lon = p.longitude;
          t.lastMove = Date.now();
        }
      }
      entityOf.set(m, e);
    }
    for (const [id, m] of markers[key]) {
      if (!seen.has(id)) {
        layers[key].removeLayer(m);
        markers[key].delete(id);
        entityOf.delete(m);
      }
    }
    return seen.size;
  }

  function refreshMarkers(matchesFn, q) {
    byFav.clear();
    byTrip.clear();
    const nowMs = Date.now();
    const useEst = state.showEstimatedPos;
    const ctx = {
      VJ: state.VJ,
      ST: state.ST,
      RA: state.RA,
      raTrips: state.plannerIndex?.raTrips || null,
      raIndex: id => state.plannerIndex?.raAlias?.get(id),
      delayOf: state.delayOf,
      stInfo: state.stInfo,
      tripInfo: state.tripInfo,
      cfg,
      nowMs
    };

    for (const k of ['ld', 'cer']) {
      for (const m of markers[k].values()) {
        const e = entityOf.get(m);
        byFav.set(favKeyOf(e, k), m);
        if (e.vehicle?.trip?.tripId) byTrip.set(e.vehicle.trip.tripId, m);
        e.__key = k;

        const chk = gpsCheck(e, k, m._track, ctx);
        m._check = e.__check = chk;

        const p = e.vehicle?.position;
        const isEst = Boolean(useEst && chk?.primary === 'est' && chk.est?.lat != null);
        const isStale = Boolean(!isEst && chk?.primary === 'renfe' && chk?.stale && chk?.disagree);

        if (p) {
          const targetLL = isEst ? [chk.est.lat, chk.est.lon] : [p.latitude, p.longitude];
          const curLL = m.getLatLng();
          if (Math.abs(curLL.lat - targetLL[0]) > 1e-6 || Math.abs(curLL.lng - targetLL[1]) > 1e-6) {
            m.setLatLng(targetLL);
          }
        }

        const hit = q ? matchesFn(e, k, q) : false;
        updateMarkerIcon(m, k, e, hit, isEst, isStale);

        if (m.isPopupOpen()) {
          m.getPopup().setContent(buildPopupHtml(e, k));
          showRoute(m);
        }
      }
    }
  }

  function updateSearchHighlights(matchesFn, q) {
    for (const k of ['ld', 'cer']) {
      for (const m of markers[k].values()) {
        const e = entityOf.get(m);
        const chk = m._check;
        const isEst = Boolean(state.showEstimatedPos && chk?.primary === 'est' && chk.est?.lat != null);
        const isStale = Boolean(!isEst && chk?.primary === 'renfe' && chk?.stale && chk?.disagree);
        const hit = q ? matchesFn(e, k, q) : false;
        updateMarkerIcon(m, k, e, hit, isEst, isStale);
      }
    }
  }

  function showRoute(m) {
    routeLayer.clearLayers();
    routeBounds = null;
    keepRoute = false;
    const e = entityOf.get(m);
    if (!e) return;
    const key = m._key;
    const info = state.tripInfo(e, key);
    const pat = info?.pat != null ? state.VJ?.patrones?.[info.pat] : null;
    if (!pat) return;

    const pts = pat.map(id => ({ id, s: state.stInfo(id) })).filter(p => p.s && p.s[1] != null);
    if (pts.length < 2) return;

    const css = getComputedStyle(document.documentElement);
    const color = info.color
      ? '#' + info.color.replace('#', '')
      : css.getPropertyValue(key === 'ld' ? '--ld' : '--cer').trim();
    const done = css.getPropertyValue('--done').trim();

    const chk = m._check;
    const p = e.vehicle?.position;
    const rawLL = p ? [p.latitude, p.longitude] : [m.getLatLng().lat, m.getLatLng().lng];

    const split = splitRouteGeometry(pts, rawLL, chk, e.vehicle?.stopId, e.vehicle?.currentStatus);
    const ll = x => [x.s[1], x.s[2]];

    if (split.past.length > 1) {
      L.polyline(split.past, {
        color: done,
        weight: 4,
        opacity: 0.85,
        dashArray: '2 7',
        lineCap: 'round',
        interactive: false
      }).addTo(routeLayer);
    }
    L.polyline(split.ahead, { color: '#fff', weight: 8, opacity: 0.9, interactive: false }).addTo(routeLayer);
    L.polyline(split.ahead, { color, weight: 5, opacity: 1, interactive: false }).addTo(routeLayer);

    // Si se está mostrando la posición estimada y difiere del último GPS, dibujamos un rastro discreto al GPS real
    if (state.showEstimatedPos && chk?.primary === 'est' && chk.est?.lat != null && p) {
      const estLL = [chk.est.lat, chk.est.lon];
      if (distM(rawLL[0], rawLL[1], estLL[0], estLL[1]) > 80) {
        L.polyline([rawLL, estLL], {
          color: '#7f8794',
          weight: 2,
          dashArray: '4 4',
          opacity: 0.85,
          interactive: false
        }).addTo(routeLayer);
        L.circleMarker(rawLL, {
          radius: 4.5,
          weight: 2,
          color: '#7f8794',
          fillColor: '#fff',
          fillOpacity: 0.9,
          dashArray: '2 2'
        })
          .bindTooltip('Último GPS recibido', { className: 'stn', direction: 'top', offset: [0, -5] })
          .addTo(routeLayer);
      }
    }

    const interR = pts.length > 14 ? 3 : 5;
    const interW = pts.length > 14 ? 2 : 3;
    pts.forEach((pt, i) => {
      const passed = split.idx >= 0 && i < split.idx;
      const end = i === 0 || i === pts.length - 1;
      const c = L.circleMarker(ll(pt), {
        radius: end ? 7 : interR,
        weight: end ? 3 : interW,
        color: passed ? done : color,
        fillColor: '#fff',
        fillOpacity: 1
      })
        .bindTooltip(pt.s[0], { className: 'stn', direction: 'top', offset: [0, -6], permanent: end })
        .addTo(routeLayer);
      if (state.hasDepartures(pt.id)) {
        c.on('click', () => onOpenStation?.(pt.id));
      }
    });

    routeBounds = L.latLngBounds(pts.map(ll));
  }

  function fitRoute() {
    if (!routeBounds) return false;
    keepRoute = true;
    map.closePopup();
    const isDesktop = window.innerWidth >= 768;
    map.fitBounds(routeBounds.pad(0.15), {
      paddingTopLeft: isDesktop ? [460, 40] : [40, 90],
      paddingBottomRight: isDesktop ? [40, 40] : [40, 170]
    });
    return true;
  }

  function showPlanRoute(legs, ra, routeColorFn) {
    routeLayer.clearLayers();
    keepRoute = true;
    const all = [];
    const css = getComputedStyle(document.documentElement);

    legs.forEach(lg => {
      const e = ra.viajes[lg.ti][6];
      const pts = [];
      for (let k = lg.kFrom; k <= lg.kTo; k++) {
        const p = ra.paradas[e[k * 3]];
        if (p && p[2] != null) pts.push([p[2], p[3]]);
      }
      const v = ra.viajes[lg.ti];
      const color = routeColorFn(v[2], v[0]);
      const col = color.startsWith('var') ? css.getPropertyValue(color.slice(4, -1)).trim() : color;
      if (pts.length >= 2) {
        L.polyline(pts, { color: '#fff', weight: 9, opacity: 0.9, interactive: false }).addTo(routeLayer);
        L.polyline(pts, { color: col, weight: 6, interactive: false }).addTo(routeLayer);
      }
      const interR = pts.length > 14 ? 3 : 4;
      pts.forEach((ll, j) => {
        L.circleMarker(ll, {
          radius: j === 0 || j === pts.length - 1 ? 7 : interR,
          weight: j === 0 || j === pts.length - 1 ? 3 : 2,
          color: col,
          fillColor: '#fff',
          fillOpacity: 1,
          interactive: false
        }).addTo(routeLayer);
      });
      all.push(...pts);

      if (lg.walkAfter) {
        const pFrom = ra.paradas[lg.walkAfter.from];
        const pTo = ra.paradas[lg.walkAfter.to];
        if (pFrom?.[2] != null && pTo?.[2] != null) {
          const wPts = [[pFrom[2], pFrom[3]], [pTo[2], pTo[3]]];
          L.polyline(wPts, {
            color: '#5d6672',
            weight: 4,
            dashArray: '5 6',
            interactive: false
          }).addTo(routeLayer);
          all.push(...wPts);
        }
      }
    });

    const keyStops = new Set([legs[0].from]);
    legs.forEach(lg => {
      keyStops.add(lg.to);
      if (lg.walkAfter) keyStops.add(lg.walkAfter.to);
    });
    keyStops.forEach(si => {
      const p = ra.paradas[si];
      if (!p || p[2] == null) return;
      L.circleMarker([p[2], p[3]], { radius: 1, opacity: 0, fillOpacity: 0 })
        .bindTooltip(p[1], { className: 'stn', permanent: true, direction: 'top', offset: [0, -8] })
        .addTo(routeLayer);
    });

    if (all.length) {
      const isDesktop = window.innerWidth >= 768;
      map.fitBounds(L.latLngBounds(all).pad(0.2), {
        paddingTopLeft: isDesktop ? [460, 40] : [30, 100],
        paddingBottomRight: isDesktop ? [40, 40] : [30, 190]
      });
    }
  }

  function applyFilters(show) {
    for (const k of ['ld', 'cer']) {
      if (show[k]) {
        if (!map.hasLayer(layers[k])) map.addLayer(layers[k]);
      } else if (map.hasLayer(layers[k])) {
        map.removeLayer(layers[k]);
      }
    }
  }

  function focusMarker(m, ensureVisibleFn) {
    ensureVisibleFn?.(m._key);
    map.setView(m.getLatLng(), Math.max(map.getZoom(), 11));
    m.openPopup();
  }

  function flyToZone(zoneKey) {
    const z = cfg.zones[zoneKey];
    if (!z) return;
    map.flyTo(z.center, z.zoom, { duration: 0.6 });
  }

  function showUserLocation(lat, lon, accuracy) {
    userLocationLayer.clearLayers();
    if (accuracy && accuracy < 5000) {
      L.circle([lat, lon], {
        radius: accuracy,
        color: '#3b82f6',
        weight: 1,
        fillColor: '#3b82f6',
        fillOpacity: 0.12,
        interactive: false
      }).addTo(userLocationLayer);
    }
    L.circleMarker([lat, lon], {
      radius: 7,
      weight: 2.5,
      color: '#ffffff',
      fillColor: '#2563eb',
      fillOpacity: 1
    }).addTo(userLocationLayer);
    map.setView([lat, lon], Math.max(map.getZoom(), 12));
  }

  return {
    map,
    markers,
    entityOf,
    byFav,
    byTrip,
    setTheme: mountTiles,
    buildStations,
    renderFeed,
    refreshMarkers,
    updateSearchHighlights,
    showRoute,
    fitRoute,
    clearRoute: () => { keepRoute = false; routeLayer.clearLayers(); },
    showPlanRoute,
    applyFilters,
    focusMarker,
    flyToZone,
    showUserLocation
  };
}

/**
 * Punto de entrada principal de Trenes en Vivo.
 * Conecta configuración, datos estáticos, feeds en directo, mapa Leaflet e interfaz.
 */

import { loadConfig } from './config.js';
import { createFeedClient } from './api.js';
import { mergeTripUpdates } from './delays.js';
import { createMapController } from './map.js';
import { buildPlannerIndex } from './planner.js';
import { createUI } from './ui.js';
import { esc, lineFromTrip, norm, trainNumber } from './utils.js';

const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch {} }
};

const $ = id => document.getElementById(id);

const NUCLEOS = {
  '10': 'Madrid', '20': 'Asturias', '30': 'Sevilla', '31': 'Cádiz',
  '32': 'Málaga', '40': 'Valencia', '41': 'Murcia/Alicante',
  '50': 'Rodalies Catalunya', '51': 'Rodalies Catalunya',
  '60': 'Bilbao', '61': 'San Sebastián', '62': 'Santander', '70': 'Zaragoza'
};

async function boot() {
  if (typeof window.L === 'undefined') {
    const st = $('status');
    if (st) {
      st.className = 'status err';
      st.innerHTML = '<span class="dot"></span>Error cargando el mapa · recargando…';
    }
    let retried = false;
    try { retried = sessionStorage.getItem('leaflet_retry') === '1'; } catch {}
    if (!retried) {
      try { sessionStorage.setItem('leaflet_retry', '1'); } catch {}
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.getRegistrations()
          .then(regs => Promise.all(regs.map(r => r.update().catch(() => {}))))
          .finally(() => location.reload());
      } else {
        location.reload();
      }
      return;
    }
    if (st) {
      st.innerHTML = '<span class="dot"></span>No se pudo cargar el mapa · <button id="retryBoot" style="border:1px solid currentColor;background:none;color:inherit;border-radius:6px;padding:1px 7px;font:600 11px var(--body);cursor:pointer">Reintentar</button>';
      $('retryBoot')?.addEventListener('click', () => {
        try { sessionStorage.removeItem('leaflet_retry'); } catch {}
        location.reload();
      });
    }
    return;
  }
  try { sessionStorage.removeItem('leaflet_retry'); } catch {}

  const cfg = await loadConfig();

  let proxy = store.get('proxy') || cfg.proxyDefault;
  const show = {
    ld: store.get('show_ld') !== '0',
    cer: store.get('show_cer') !== '0'
  };
  let favs = (() => {
    try { return JSON.parse(store.get('favs') || '[]'); } catch { return []; }
  })();

  let zone = store.get('zone') || cfg.defaultZone || 'asturias';
  if (!cfg.zones[zone]) zone = 'asturias';

  let themePref = store.get('theme') || 'auto';
  let showEstimatedPos = store.get('show_est') !== '0';

  const delays = new Map();
  const delaysNum = new Map();
  let alerts = [];
  let ST = {};
  let VJ = null;
  let RA = null;
  let raPromise = null;
  let plannerIndex = null;
  let salidasSet = new Set();

  const stInfo = id => {
    const v = ST[id];
    return Array.isArray(v) ? v : (v ? [v, null, null] : null);
  };
  const stName = id => (id ? (stInfo(id)?.[0] || 'Estación ' + id) : '—');
  const hasDepartures = id => Boolean(id && salidasSet.has(id));

  function rowInfo(row) {
    if (!row || !VJ) return null;
    const [ri, o, d, sign, pat] = row;
    const ruta = VJ.rutas[ri] || ['', '', ''];
    return {
      line: ruta[0] || ruta[1],
      longName: ruta[1],
      color: ruta[2],
      routeIdx: ri,
      origin: o,
      dest: d,
      sign,
      pat
    };
  }

  function tripInfo(e, key) {
    if (!VJ) return null;
    const tid = e.vehicle?.trip?.tripId || '';
    return rowInfo(
      key === 'ld'
        ? VJ.ld[trainNumber(e, 'ld')]
        : (VJ.cer[tid] || VJ.cerNum[tid.slice(0, 2) + '|' + trainNumber(e, 'cer')])
    );
  }

  function infoByFav(k) {
    if (!VJ) return null;
    return rowInfo(k.startsWith('l:') ? VJ.ld[k.slice(2)] : VJ.cerNum[k.slice(2)]);
  }

  function delayOf(e, key) {
    const tid = e.vehicle?.trip?.tripId || '';
    return key === 'ld'
      ? (delaysNum.get(trainNumber(e, 'ld')) || delays.get(tid))
      : delays.get(tid);
  }

  function routeAlerts(info, tid) {
    return alerts.filter(
      a => a.trips.includes(tid) || (info && a.routes.some(r => VJ?.rutaId?.[r] === info.routeIdx))
    );
  }

  function matches(e, key, q) {
    if (!q) return false;
    const nq = norm(q);
    const info = tripInfo(e, key);
    const hay = norm(
      [
        trainNumber(e, key),
        info?.line,
        lineFromTrip(e.vehicle?.trip?.tripId),
        stName(info?.dest),
        stName(info?.origin),
        info?.sign
      ]
        .filter(Boolean)
        .join(' ')
    );
    return hay.includes(nq);
  }

  function loadRA() {
    if (!raPromise) {
      const path = cfg.zones?.asturias?.dataFile || 'datos/rutas-asturias.json';
      raPromise = fetch(path, { cache: 'no-cache' })
        .then(r => (r.ok ? r.json() : null))
        .catch(() => null)
        .then(ra => {
          RA = ra;
          state.RA = ra;
          if (!ra) return null;
          plannerIndex = buildPlannerIndex(ra, cfg);
          state.plannerIndex = plannerIndex;
          return ra;
        });
    }
    return raPromise;
  }

  const state = {
    get VJ() { return VJ; },
    get ST() { return ST; },
    get RA() { return RA; },
    set RA(v) { RA = v; },
    get plannerIndex() { return plannerIndex; },
    set plannerIndex(v) { plannerIndex = v; },
    get favs() { return favs; },
    get alerts() { return alerts; },
    get delays() { return delays; },
    get delaysNum() { return delaysNum; },
    get proxy() { return proxy; },
    get zone() { return zone; },
    get themePref() { return themePref; },
    get showEstimatedPos() { return showEstimatedPos; },
    setShowEstimatedPos(v) {
      showEstimatedPos = v;
      store.set('show_est', v ? '1' : '0');
    },
    isFav: k => favs.some(f => f.k === k),
    toggleFav(k, n, kind) {
      favs = favs.some(f => f.k === k) ? favs.filter(f => f.k !== k) : [...favs, { k, n, kind }];
      store.set('favs', JSON.stringify(favs));
    },
    ensureVisible(key) {
      if (!show[key]) {
        show[key] = true;
        store.set('show_' + key, '1');
        applyFiltersUI();
      }
    },
    stInfo,
    stName,
    hasDepartures,
    tripInfo,
    infoByFav,
    delayOf,
    routeAlerts,
    matches,
    loadRA
  };

  let mapCtrl;
  let ui;

  const sysDark = matchMedia('(prefers-color-scheme: dark)');
  function resolveTheme(pref) {
    if (pref === 'light' || pref === 'dark') return pref;
    return sysDark.matches ? 'dark' : 'light';
  }
  function applyTheme(pref) {
    themePref = pref;
    store.set('theme', pref);
    const html = document.documentElement;
    if (pref === 'auto') html.removeAttribute('data-theme');
    else html.setAttribute('data-theme', pref);
    mapCtrl?.setTheme(resolveTheme(pref));
  }
  sysDark.addEventListener('change', () => {
    if (themePref === 'auto') mapCtrl?.setTheme(resolveTheme('auto'));
  });

  function closeSearchResults() {
    $('results').hidden = true;
    $('q').blur();
  }

  ui = createUI({
    cfg,
    store,
    state,
    getMapCtrl: () => mapCtrl,
    onZoneChange(z) {
      if (!cfg.zones[z]) return;
      zone = z;
      store.set('zone', z);
      mapCtrl.flyToZone(z);
    },
    onThemeChange: applyTheme,
    onProxySave(val) {
      proxy = val || cfg.proxyDefault;
      store.set('proxy', val);
      tick = 0;
    },
    onRefresh: () => refresh()
  });

  mapCtrl = createMapController({
    cfg,
    store,
    state,
    onOpenStation: id => ui.openStation(id),
    onSearchClose: closeSearchResults,
    buildPopupHtml: (e, key) => ui.buildPopupHtml(e, key)
  });

  applyTheme(themePref);
  ui.attachPopupDelegation();
  ui.syncSettingsUI();

  /* ---------- Avisos parser ---------- */
  function nucleoOf(routeId) {
    return NUCLEOS[String(routeId).slice(0, 2)] || 'Otros';
  }

  function parseAlerts(data) {
    return (data?.entity || [])
      .filter(x => x.alert)
      .map(x => {
        const a = x.alert;
        const ie = a.informedEntity || [];
        const tr = a.descriptionText?.translation || a.headerText?.translation || [];
        const text = (tr.find(t => (t.language || 'es').startsWith('es')) || tr[0] || {}).text || '';
        const routes = [...new Set(ie.map(i => i.routeId).filter(Boolean))];
        const trips = ie.map(i => i.trip?.tripId).filter(Boolean);
        const nucleos = new Set(routes.map(nucleoOf));
        if (!nucleos.size) nucleos.add('Otros');
        return {
          id: x.id,
          text,
          start: Number(a.activePeriod?.[0]?.start || 0),
          routes,
          trips,
          nucleos
        };
      })
      .filter(a => a.text)
      .sort((a, b) => b.start - a.start);
  }

  /* ---------- Red y actualización en vivo ---------- */
  const client = createFeedClient({
    getProxy: () => proxy,
    getBatchUrl: () => cfg.liveBatchUrl
  });

  let tick = 0;
  async function refresh() {
    const withAlerts = tick++ % 3 === 0 || !alerts.length;
    let got;
    try {
      got = await client.fetchFeeds({
        showLd: show.ld,
        showCer: show.cer,
        withAlerts
      });
    } catch {
      got = null;
    }
    if (!got || got.aborted) return;

    const nowSec = Date.now() / 1000;
    if (got.tuLd || got.tuCer) {
      if (got.tuLd) {
        if (!show.cer) delays.clear();
        delaysNum.clear();
        mergeTripUpdates(got.tuLd, true, delays, delaysNum, nowSec);
      }
      if (got.tuCer) {
        delays.clear();
        if (got.tuLd) mergeTripUpdates(got.tuLd, true, delays, delaysNum, nowSec);
        mergeTripUpdates(got.tuCer, false, delays, delaysNum, nowSec);
      }
    }

    if (got.alerts) {
      alerts = parseAlerts(got.alerts);
      $('nAl').textContent = alerts.length;
      if (!$('alertsSheet').hidden) ui.renderAlerts();
    }

    if (got.posLd) $('nLd').textContent = mapCtrl.renderFeed('ld', got.posLd);
    if (got.posCer) $('nCer').textContent = mapCtrl.renderFeed('cer', got.posCer);

    mapCtrl.refreshMarkers(matches, $('q').value.trim());
    if (!$('favsSheet').hidden) ui.renderFavs();
    if (!$('stationSheet').hidden) ui.renderStation();
    if (!$('planSheet').hidden) ui.renderPlan();

    const ok = Boolean(got.posLd || got.posCer);
    const st = $('status');
    const now = new Date().toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    const total = (show.ld ? mapCtrl.markers.ld.size : 0) + (show.cer ? mapCtrl.markers.cer.size : 0);
    st.className = 'status' + (ok ? '' : ' err');
    st.innerHTML =
      '<span class="dot"></span>' +
      (!ok
        ? navigator.onLine === false
          ? 'Sin conexión a internet'
          : 'Sin conexión con Renfe · reintento en 20 s'
        : total === 0
          ? `Ningún tren circulando ahora · ${now}`
          : `Actualizado ${now}`);
    $('banner').hidden = ok || Boolean(proxy);
  }

  /* ---------- Controles de filtro y búsqueda ---------- */
  function applyFiltersUI() {
    for (const k of ['ld', 'cer']) {
      $(k === 'ld' ? 'fLd' : 'fCer').setAttribute('aria-pressed', String(show[k]));
    }
    mapCtrl.applyFilters(show);
  }

  $('fLd').addEventListener('click', () => {
    show.ld = !show.ld;
    store.set('show_ld', show.ld ? '1' : '0');
    applyFiltersUI();
    if (show.ld) refresh();
  });

  $('fCer').addEventListener('click', () => {
    show.cer = !show.cer;
    store.set('show_cer', show.cer ? '1' : '0');
    applyFiltersUI();
    if (show.cer) refresh();
  });

  let searchT;
  let stationNormCache = null;
  function getStationNames() {
    if (!stationNormCache && VJ?.conSalidas) {
      stationNormCache = VJ.conSalidas.map(id => [id, stName(id), norm(stName(id))]);
    }
    return stationNormCache || [];
  }

  function clearSearch() {
    clearTimeout(searchT);
    $('q').value = '';
    $('qClear').hidden = true;
    $('results').hidden = true;
    $('results').innerHTML = '';
    $('q').blur();
    mapCtrl.updateSearchHighlights(matches, '');
  }

  $('qClear').addEventListener('click', clearSearch);
  $('q').addEventListener('keydown', ev => {
    if (ev.key === 'Escape') clearSearch();
  });
  $('q').addEventListener('focus', () => {
    if ($('results').innerHTML && $('q').value.trim().length >= 3) $('results').hidden = false;
  });
  $('results').addEventListener('click', ev => {
    const b = ev.target.closest('button[data-id]');
    if (!b) return;
    closeSearchResults();
    ui.openStation(b.dataset.id);
  });

  $('q').addEventListener('input', () => {
    $('qClear').hidden = !$('q').value;
    clearTimeout(searchT);
    searchT = setTimeout(() => {
      const q = $('q').value.trim();
      mapCtrl.updateSearchHighlights(matches, q);

      const res = $('results');
      if (q.length >= 3) {
        const nq = norm(q);
        const hits = getStationNames()
          .filter(([, , nn]) => nn.includes(nq))
          .sort((a, b) => a[2].indexOf(nq) - b[2].indexOf(nq) || a[1].length - b[1].length)
          .slice(0, 4);
        res.innerHTML = hits
          .map(([id, n]) => `<button data-id="${esc(id)}">${esc(n)}<span>Salidas →</span></button>`)
          .join('');
        res.hidden = !hits.length;
      } else {
        res.hidden = true;
      }

      if (q.length < 2) return;
      const hits = [];
      for (const k of ['ld', 'cer']) {
        if (!show[k]) continue;
        for (const m of mapCtrl.markers[k].values()) {
          if (matches(mapCtrl.entityOf.get(m), k, q)) hits.push(m);
        }
      }
      if (hits.length === 1) {
        mapCtrl.map.setView(hits[0].getLatLng(), Math.max(mapCtrl.map.getZoom(), 11));
        hits[0].openPopup();
      } else if (hits.length > 1) {
        mapCtrl.map.fitBounds(L.latLngBounds(hits.map(m => m.getLatLng())).pad(0.2), { maxZoom: 12 });
      }
    }, 280);
  });

  $('locate').addEventListener('click', () => {
    if (!navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(p => {
      mapCtrl.showUserLocation(p.coords.latitude, p.coords.longitude, p.coords.accuracy);
    });
  });

  /* ---------- Instalar en el móvil ---------- */
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  let deferredPrompt = null;

  function showInstall(text, canPrompt) {
    if (standalone || store.get('installSeen')) return;
    $('installTxt').textContent = text;
    $('installGo').hidden = !canPrompt;
    $('install').hidden = false;
  }

  $('installX').addEventListener('click', () => {
    $('install').hidden = true;
    store.set('installSeen', '1');
  });
  window.addEventListener('beforeinstallprompt', e => {
    e.preventDefault();
    deferredPrompt = e;
    showInstall('Instálala en tu móvil para abrirla como una app más.', true);
  });
  $('installGo').addEventListener('click', async () => {
    if (!deferredPrompt) return;
    deferredPrompt.prompt();
    await deferredPrompt.userChoice;
    deferredPrompt = null;
    $('installX').click();
  });
  if (isIOS) {
    setTimeout(() => showInstall('Pulsa el botón Compartir de Safari y elige «Añadir a pantalla de inicio».', false), 4000);
  }

  /* ---------- Eventos de conectividad ---------- */
  window.addEventListener('online', () => refresh());
  window.addEventListener('offline', () => {
    $('status').className = 'status err';
    $('status').innerHTML = '<span class="dot"></span>Sin conexión a internet';
  });

  /* ---------- Carga inicial coordinada ---------- */
  applyFiltersUI();
  ui.renderFavs();

  const staticPromise = Promise.all([
    fetch('datos/estaciones.json', { cache: 'no-cache' }).then(r => (r.ok ? r.json() : {})).catch(() => ({})),
    fetch('datos/viajes.json', { cache: 'no-cache' }).then(r => (r.ok ? r.json() : null)).catch(() => null),
    loadRA()
  ]).then(([st, vj]) => {
    ST = st || {};
    VJ = vj;
    salidasSet = new Set(VJ?.conSalidas || []);
    stationNormCache = null;
    mapCtrl.buildStations();
    mapCtrl.refreshMarkers(matches, $('q').value.trim());
    ui.renderFavs();
  });

  await Promise.all([staticPromise, refresh()]);

  // Soporte de acceso directo PWA (?plan=1)
  if (new URLSearchParams(location.search).get('plan') === '1') {
    ui.openPlan();
  }

  setInterval(() => { if (!document.hidden) refresh(); }, cfg.refreshMs || 20000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
}

boot().catch(err => {
  const st = $('status');
  if (st) {
    st.className = 'status err';
    st.innerHTML = '<span class="dot"></span>Error al iniciar la app · recarga la página';
  }
  console.error(err);
});

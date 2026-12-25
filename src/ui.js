/**
 * Capa de interfaz de usuario: popups, salidas por estación, favoritos,
 * avisos, planificador «Cómo ir» y ajustes.
 */

import {
  cerNumFromTrip,
  contrastColor,
  delayBadgeHtml,
  esc,
  extractPlatform,
  favKeyOf,
  formatDuration,
  hhmm,
  lineFromTrip,
  norm,
  trainNumber
} from './utils.js';
import {
  evaluateTransfer,
  nearestStation,
  planOptions,
  searchPlaces
} from './planner.js';

const STATUS_TXT = {
  STOPPED_AT: 'Parado en',
  IN_TRANSIT_TO: 'En marcha hacia',
  INCOMING_AT: 'Llegando a'
};

export function createUI({ cfg, store, state, getMapCtrl, onZoneChange, onThemeChange, onProxySave, onRefresh }) {
  const $ = id => document.getElementById(id);

  function chipStyle(hex) {
    if (!hex) return '';
    const bg = '#' + String(hex).replace('#', '');
    return ` style="background:${esc(bg)};color:${contrastColor(bg)}"`;
  }

  function dayPrefix(d) {
    const today = new Date();
    const tm = new Date();
    tm.setDate(today.getDate() + 1);
    if (d.toDateString() === today.toDateString()) return '';
    if (d.toDateString() === tm.toDateString()) return 'mañana';
    return d.toLocaleDateString('es-ES', { weekday: 'short' });
  }

  /* ---------- Hojas deslizantes / modales ---------- */
  function closeSheets() {
    document.querySelectorAll('.sheet').forEach(s => { s.hidden = true; });
    const bd = $('backdrop');
    if (bd) bd.hidden = true;
  }

  function openSheet(id) {
    document.querySelectorAll('.sheet').forEach(s => { s.hidden = s.id !== id; });
    const bd = $('backdrop');
    if (bd) bd.hidden = false;
  }

  document.querySelectorAll('[data-close]').forEach(b => {
    b.addEventListener('click', closeSheets);
  });
  $('backdrop')?.addEventListener('click', closeSheets);
  document.addEventListener('keydown', ev => {
    if (ev.key === 'Escape') {
      const anyOpen = [...document.querySelectorAll('.sheet')].some(s => !s.hidden);
      if (anyOpen) closeSheets();
    }
  });

  /* ---------- Ficha del tren (Popup) ---------- */
  function estadoHtml(e, v, stLabel) {
    const renfe = `${esc(STATUS_TXT[v.currentStatus] || 'Cerca de')} ${stLabel}`;
    const c = e.__check;
    const low = t => esc(t.charAt(0).toLowerCase() + t.slice(1));
    if (!c) return renfe;

    const d = state.delayOf(e, e.__key);
    const dm = Math.round(Math.max(0, (d?.delay || 0) / 60));

    if (c.primary === 'est') {
      const others = c.agree
        ? `Renfe y GPS: ${renfe}`
        : `Renfe indica: ${renfe} · Último GPS ${low(c.gps.text)}`;
      const srcTxt = c.est.hasLiveDelay
        ? `por horario${dm ? ` + ${dm} min de retraso` : ''}`
        : 'según horario programado';
      return `Estimado: ${low(c.est.text)} <span class="sub2">${srcTxt} · ${others}</span>`;
    }

    const estNote = c.est
      ? ` <span class="sub2">Según horario${dm ? ` + ${dm} min` : ''}: ${low(c.est.text)}</span>`
      : '';

    if (!c.disagree) return renfe + estNote;
    if (c.primary === 'gps') {
      return `${esc(c.gps.text)} <span class="sub2">según el GPS${c.est?.match ? ' y el horario' : ''} · Renfe indica: ${renfe}</span>`;
    }
    if (c.stale) {
      const ageTxt = c.measured
        ? 'El punto del mapa es una posición antigua'
        : `El punto del mapa no se mueve desde hace ${Math.round(c.ageMin)} min: puede ser una posición antigua`;
      return `${renfe} <span class="sub2 warn2">${ageTxt} (${low(c.gps.text)})</span>`;
    }
    return `${renfe} <span class="sub2">El GPS lo sitúa ${low(c.gps.text)}</span>${estNote}`;
  }

  function posHtml(e, v) {
    const c = e.__check;
    if (v.timestamp) {
      const age = Math.round((Date.now() - Number(v.timestamp) * 1000) / 60000);
      return `<dt>Posición</dt><dd>${hhmm(new Date(Number(v.timestamp) * 1000))}${
        age >= 2 ? ` <span class="${age > 3 ? 'warn2' : ''}">(hace ${age} min)</span>` : ''
      }</dd>`;
    }
    if (c && c.ageMin != null && c.ageMin > 3) {
      return `<dt>Posición</dt><dd><span class="warn2">sin moverse en el mapa desde hace ${Math.round(c.ageMin)} min</span></dd>`;
    }
    return '';
  }

  function buildPopupHtml(e, key) {
    if (!e?.vehicle) return '';
    const v = e.vehicle;
    const info = state.tripInfo(e, key);
    const d = state.delayOf(e, key);
    const tid = v.trip?.tripId || '';
    const num = trainNumber(e, key);
    const line = info?.line || (key === 'cer' ? lineFromTrip(tid) : '');
    const kind = key === 'ld' ? (line || 'Larga / media distancia') : 'Cercanías';
    const chip = key === 'cer' && line ? `<span class="ln"${chipStyle(info?.color)}>${esc(line)}</span>` : '';
    const plat = extractPlatform(v.vehicle?.label);
    const platHtml = plat ? `<span class="plat">Vía ${esc(plat)}</span>` : '';

    let route = '';
    if (info?.origin || info?.dest) {
      route = `<div class="route">${esc(state.stName(info.origin))} <span>→</span> ${esc(
        info.sign && key === 'cer' ? info.sign : state.stName(info.dest)
      )}</div>`;
    } else if (info?.longName) {
      route = `<div class="route">${esc(info.longName)}</div>`;
    }

    const stLabel = state.hasDepartures(v.stopId)
      ? `<button class="link" data-action="station" data-id="${esc(v.stopId)}">${esc(state.stName(v.stopId))}</button>`
      : esc(state.stName(v.stopId));

    const al = key === 'cer' ? state.routeAlerts(info, tid) : [];
    const fk = favKeyOf(e, key);
    const fav = state.isFav(fk);

    return `<div class="pop">
      <div class="kind">${chip}<span>${esc(kind)}</span>${platHtml}</div>
      <div class="num">Tren ${esc(num)}</div>
      ${route}
      <dl>
        <dt>Estado</dt><dd>${estadoHtml(e, v, stLabel)}</dd>
        <dt>Retraso</dt><dd>${delayBadgeHtml(d) || '<span style="color:var(--muted)">Sin datos</span>'}</dd>
        ${posHtml(e, v)}
      </dl>
      <div class="actions">
        <button class="${fav ? 'on' : ''}" data-action="fav" data-fk="${esc(fk)}" data-num="${esc(num)}" data-kind="${esc(key)}">${
          fav ? '★ En favoritos' : '☆ Favorito'
        }</button>
        ${info?.pat != null ? '<button data-action="fit">Ver recorrido</button>' : ''}
      </div>
      ${
        al.length
          ? `<button class="alink" data-action="alerts" data-ids="${esc(JSON.stringify(al.map(a => a.id)))}">⚠︎ ${al.length} aviso${al.length > 1 ? 's' : ''} en esta línea</button>`
          : ''
      }
    </div>`;
  }

  /* ---------- Salidas de una estación ---------- */
  const depCache = new Map();
  let currentStation = null;

  async function openStation(id) {
    currentStation = id;
    const mapCtrl = getMapCtrl();
    const s = state.stInfo(id);
    $('stTitle').innerHTML = `${esc(state.stName(id))}<small>Próximas salidas</small><span class="stacts" id="stActs" hidden>
      <button data-action="plan-station" data-id="${esc(id)}" data-which="from">Salir de aquí</button>
      <button data-action="plan-station" data-id="${esc(id)}" data-which="to">Ir hasta aquí</button></span>`;

    state.loadRA().then(ra => {
      if (ra && state.plannerIndex?.raAlias?.get(id) != null && $('stActs')) {
        $('stActs').hidden = false;
      }
    });

    $('stRows').innerHTML = '<p class="empty">Cargando horarios…</p>';
    mapCtrl.map.closePopup();
    openSheet('stationSheet');
    if (s && s[1] != null && mapCtrl.map.getZoom() < 11) {
      mapCtrl.map.setView([s[1], s[2]], 12);
    }
    try {
      let c = depCache.get(id);
      if (!c || Date.now() - c.t > 600000) {
        const r = await fetch(`datos/salidas/${encodeURIComponent(id)}.json`);
        if (!r.ok) throw new Error();
        c = { t: Date.now(), list: await r.json() };
        depCache.set(id, c);
      }
      if (currentStation === id) renderStation();
    } catch {
      $('stRows').innerHTML = '<p class="empty">No hay horarios para esta estación.</p>';
    }
  }

  function renderStation() {
    const c = depCache.get(currentStation);
    if (!c) return;
    const mapCtrl = getMapCtrl();
    const nowMin = Date.now() / 60000;
    const liveDelay = x =>
      Math.abs(x[0] - nowMin) < 240
        ? (x[1] === 0 ? state.delaysNum.get(x[6]) : state.delays.get(x[2]))
        : null;

    const merged = new Map();
    for (const x of c.list) {
      const n = x[6] || cerNumFromTrip(x[2]) || x[2];
      let id = n + '@' + x[0];
      for (const dt of [-2, -1, 1, 2]) {
        if (merged.has(n + '@' + (x[0] + dt))) {
          id = n + '@' + (x[0] + dt);
          break;
        }
      }
      const prev = merged.get(id);
      if (!prev) {
        merged.set(id, { x, d: liveDelay(x), extra: [] });
      } else {
        const d = liveDelay(x);
        if (!prev.d && d) {
          prev.extra.push(prev.x[3]);
          prev.x = x;
          prev.d = d;
        } else {
          prev.extra.push(x[3]);
        }
      }
    }

    const list = [...merged.values()]
      .map(o => ({ ...o, est: o.x[0] + (o.d && !o.d.cancelled ? Math.max(0, o.d.delay / 60) : 0) }))
      .filter(o => o.est >= nowMin - 1)
      .sort((a, b) => a.est - b.est)
      .slice(0, 25);

    if (!list.length) {
      $('stRows').innerHTML = '<p class="empty">No quedan salidas programadas en los próximos días.</p>';
      return;
    }

    const chipOf = (ri, tipo) => {
      const r = state.VJ?.rutas?.[ri] || ['', '', ''];
      const name = r[0] || r[1];
      return name ? `<span class="ln${tipo === 0 ? ' ld' : ''}"${tipo === 1 ? chipStyle(r[2]) : ''}>${esc(name)}</span>` : '';
    };

    $('stRows').innerHTML = list
      .map(({ x: [t, tipo, key, ri, dest, sign, num], d, extra }) => {
        const soon = Math.abs(t - nowMin) < 240;
        const mins = d ? Math.round(d.delay / 60) : 0;
        const sched = new Date(t * 60000);
        const est = new Date((t + Math.max(0, mins)) * 60000);
        const m = soon ? (tipo === 0 ? mapCtrl.byFav.get('l:' + num) : mapCtrl.byTrip.get(key)) : null;
        const dTag = dayPrefix(sched);
        const chip = [...new Set([chipOf(ri, tipo), ...extra.map(r => chipOf(r, tipo === 0 ? 1 : 0))])].join('');
        const tag = m ? 'button' : 'div';
        const attr = m ? ` data-action="focus-trip" data-tipo="${tipo}" data-key="${esc(tipo === 0 ? num : key)}"` : '';
        return `<${tag} class="row"${attr}>
          <div class="t">${hhmm(mins > 0 ? est : sched)}${mins > 0 ? `<s>${hhmm(sched)}</s>` : ''}${
            dTag ? `<s style="text-decoration:none">${esc(dTag)}</s>` : ''
          }</div>
          <div class="what"><div class="dest">${esc(tipo === 1 && sign ? sign : state.stName(dest))}</div>
            <div class="sub">${chip}Tren ${esc(num || cerNumFromTrip(key) || '')}${m ? ' · <span class="live">● en el mapa</span>' : ''}</div></div>
          <div class="end">${delayBadgeHtml(d)}</div>
        </${tag}>`;
      })
      .join('');
  }

  $('stTitle').addEventListener('click', ev => {
    const b = ev.target.closest('[data-action="plan-station"]');
    if (!b) return;
    planFromStation(b.dataset.id, b.dataset.which);
  });

  $('stRows').addEventListener('click', ev => {
    const b = ev.target.closest('[data-action="focus-trip"]');
    if (!b) return;
    const mapCtrl = getMapCtrl();
    const m = Number(b.dataset.tipo) === 0
      ? mapCtrl.byFav.get('l:' + b.dataset.key)
      : mapCtrl.byTrip.get(b.dataset.key);
    if (m) focusMarker(m);
  });

  /* ---------- Favoritos ---------- */
  function toggleFav(k, n, kind) {
    const mapCtrl = getMapCtrl();
    state.toggleFav(k, n, kind);
    const open = [...mapCtrl.markers.ld.values(), ...mapCtrl.markers.cer.values()].find(m => m.isPopupOpen());
    mapCtrl.refreshMarkers(state.matches, $('q').value.trim());
    renderFavs();
    if (open) setTimeout(() => { if (!open.isPopupOpen()) open.openPopup(); }, 0);
  }

  function renderFavs() {
    const mapCtrl = getMapCtrl();
    $('nFav').textContent = state.favs.length;
    if (!state.favs.length) {
      $('favRows').innerHTML = '<p class="empty">Aún no tienes trenes favoritos.</p>';
      return;
    }
    $('favRows').innerHTML = state.favs
      .map(f => {
        const m = mapCtrl.byFav.get(f.k);
        const e = m && mapCtrl.entityOf.get(m);
        const info = e ? state.tripInfo(e, m._key) : state.infoByFav(f.k);
        const route = info ? `${state.stName(info.origin)} → ${f.kind === 'cer' && info.sign ? info.sign : state.stName(info.dest)}` : '';
        const label = f.kind === 'ld' ? (info?.line || 'Larga distancia') : 'Cercanías' + (info?.line ? ' ' + info.line : '');
        const status = e ? `${STATUS_TXT[e.vehicle.currentStatus] || 'Cerca de'} ${state.stName(e.vehicle.stopId)}` : 'No circula ahora';
        return `<div class="row">
          <div class="t">${esc(f.n)}</div>
          <div class="what"><div class="dest">${esc(route || label)}</div>
            <div class="sub">${route ? esc(label) + ' · ' : ''}${e ? `<span class="live">● ${esc(status)}</span>` : esc(status)}</div></div>
          <div class="end">${e ? delayBadgeHtml(state.delayOf(e, m._key)) : ''}
            ${e ? `<button class="unfav" data-action="locate-fav" data-fk="${esc(f.k)}">Ver</button>` : ''}
            <button class="unfav" data-action="unfav" data-fk="${esc(f.k)}">Quitar</button></div>
        </div>`;
      })
      .join('');
  }

  $('favRows').addEventListener('click', ev => {
    const b = ev.target.closest('button[data-action]');
    if (!b) return;
    if (b.dataset.action === 'locate-fav') {
      const m = getMapCtrl().byFav.get(b.dataset.fk);
      if (m) focusMarker(m);
    } else if (b.dataset.action === 'unfav') {
      toggleFav(b.dataset.fk);
    }
  });

  function focusMarker(m) {
    closeSheets();
    getMapCtrl().focusMarker(m, state.ensureVisible);
  }

  $('favsBtn').addEventListener('click', () => {
    renderFavs();
    openSheet('favsSheet');
  });

  /* ---------- Cómo ir (rutas por poblaciones y transbordos en Asturias) ---------- */
  const plan = {
    from: null, // { label, stops, isTown }
    to: null,
    mode: 'depart',
    opts: [],
    open: -1,
    focus: 'from',
    suggList: [],
    recents: (() => {
      try { return JSON.parse(store.get('plan_recents') || '[]'); } catch { return []; }
    })()
  };

  function raDate(m) {
    return new Date((state.RA.base + m) * 60000);
  }

  function raName(i) {
    return state.RA?.paradas?.[i]?.[1] || '—';
  }

  function routeColor(ri, tipo) {
    const c = state.VJ?.rutas?.[ri]?.[2];
    return c ? '#' + c : `var(--${tipo === 0 ? 'ld' : 'cer'})`;
  }

  function lineChip(ri, tipo) {
    const r = state.VJ?.rutas?.[ri] || ['', '', ''];
    const name = r[0] || r[1] || (tipo === 0 ? 'Tren' : 'Cercanías');
    return `<span class="ln${tipo === 0 ? ' ld' : ''}"${tipo === 1 ? chipStyle(r[2]) : ''}>${esc(name)}</span>`;
  }

  function legLive(v, depRel) {
    if (!state.RA) return null;
    const nowRel = Date.now() / 60000 - state.RA.base;
    if (Math.abs(depRel - nowRel) > 240) return null;
    return v[0] === 0 ? state.delaysNum.get(v[3]) : state.delays.get(v[1]);
  }

  function dayTag(m) {
    const d = raDate(m);
    const t = new Date();
    const tm = new Date();
    tm.setDate(t.getDate() + 1);
    if (d.toDateString() === t.toDateString()) return '';
    return `<small class="daytag">${
      d.toDateString() === tm.toDateString() ? 'Mañana' : esc(d.toLocaleDateString('es-ES', { weekday: 'short' }))
    }</small>`;
  }

  function populatePlanDays() {
    const sel = $('pDay');
    const prev = sel.value || '0';
    const days = Math.max(2, state.RA?.dias || cfg.dataWindowDays || 2);
    const opts = [];
    for (let i = 0; i < days; i++) {
      const d = new Date();
      d.setDate(d.getDate() + i);
      const label = i === 0 ? 'Hoy' : i === 1 ? 'Mañana' : d.toLocaleDateString('es-ES', { weekday: 'short', day: 'numeric' });
      opts.push(`<option value="${i}">${esc(label)}</option>`);
    }
    sel.innerHTML = opts.join('');
    sel.value = Number(prev) < days ? prev : '0';
  }

  function saveRecentTrip(from, to) {
    if (!from || !to) return;
    const entry = {
      from: { label: from.label, ids: from.stops.map(i => state.RA.paradas[i][0]), isTown: Boolean(from.isTown) },
      to: { label: to.label, ids: to.stops.map(i => state.RA.paradas[i][0]), isTown: Boolean(to.isTown) }
    };
    const key = `${entry.from.label}→${entry.to.label}`;
    plan.recents = [entry, ...plan.recents.filter(r => `${r.from.label}→${r.to.label}` !== key)].slice(0, 4);
    store.set('plan_recents', JSON.stringify(plan.recents));
  }

  function renderPlan() {
    const box = $('pResults');
    const RA = state.RA;
    const idx = state.plannerIndex;
    if (!RA || !idx) {
      box.innerHTML = '<p class="empty">Aún no hay horarios de rutas. Se generan en la próxima actualización de datos.</p>';
      return;
    }
    if (!plan.from || !plan.to) {
      box.innerHTML = '<p class="empty">Elige una población o estación de salida y llegada.</p>';
      return;
    }
    const overlap = plan.from.stops.length === 1 && plan.to.stops.length === 1 && plan.from.stops[0] === plan.to.stops[0];
    if (overlap) {
      box.innerHTML = '<p class="empty">La salida y la llegada son la misma estación.</p>';
      return;
    }

    const day = +$('pDay').value || 0;
    const [h, m] = ($('pTime').value || '').split(':').map(Number);
    const d = new Date();
    if (!Number.isNaN(h)) d.setHours(h, m || 0, 0, 0);
    d.setDate(d.getDate() + day);

    const t0 = Math.floor(d.getTime() / 60000) - RA.base;
    const nowRel = Date.now() / 60000 - RA.base;
    const liveAdjust = Math.abs(t0 - nowRel) <= 360
      ? {
          nowRel,
          getLive: ti => {
            const v = RA.viajes[ti];
            if (!v || !v[6]?.length) return null;
            return legLive(v, v[6][2]);
          }
        }
      : null;

    plan.opts = planOptions(plan.from.stops, plan.to.stops, t0, idx, cfg, {
      mode: plan.mode,
      liveAdjust
    });

    if (!plan.opts.length) {
      box.innerHTML = plan.mode === 'arrive'
        ? '<p class="empty">No hay trayectos que lleguen antes de esa hora.</p>'
        : '<p class="empty">No hay trayectos a partir de esa hora entre estos puntos.</p>';
      return;
    }

    saveRecentTrip(plan.from, plan.to);

    const askedDay = new Date(d);
    askedDay.setHours(0, 0, 0, 0);
    const noneThatDay = plan.mode === 'depart' && raDate(plan.opts[0].dep).toDateString() !== askedDay.toDateString();
    const notice = noneThatDay
      ? `<p class="empty" style="padding-bottom:0">No quedan trayectos ${day === 0 ? 'hoy' : 'ese día'} a partir de esa hora. Primeros del día siguiente:</p>`
      : '';

    box.innerHTML =
      notice +
      '<div class="opts">' +
      plan.opts
        .map((o, i) => {
          const dur = Math.round(o.arr - o.dep);
          const xf = o.legs.length - 1;
          let worstIssue = '';
          let checked = false;
          let hasProblem = false;

          const legsHtml = o.legs
            .map((L, j) => {
              const v = RA.viajes[L.ti];
              const live = legLive(v, L.schedDep ?? L.dep);
              let xferHtml = '';

              if (j < o.legs.length - 1) {
                const N = o.legs[j + 1];
                const vn = RA.viajes[N.ti];
                const ln = legLive(vn, N.schedDep ?? N.dep);
                const ev = evaluateTransfer(L, N, RA, cfg, live, ln);
                if ((live || ln) && L.arr - nowRel <= 180) checked = true;

                if (ev.status !== 'ok') {
                  hasProblem = true;
                  if (!worstIssue) {
                    worstIssue = `<span class="risk">${
                      ev.status === 'cancelled'
                        ? esc(ev.text)
                        : ev.status === 'missed'
                          ? `${esc(ev.text)} en ${esc(raName(L.to))}`
                          : `Transbordo en riesgo en ${esc(raName(L.to))}`
                    }</span>`;
                  }
                }
                const walkBadge = L.walkAfter
                  ? ` · <span class="walk-xfer">🚶 ${esc(raName(L.walkAfter.from))} → ${esc(raName(L.walkAfter.to))}</span>`
                  : '';
                xferHtml = `<div class="xfer${ev.status !== 'ok' ? ' bad' : ''}">Transbordo en ${esc(raName(L.to))} · ${esc(ev.text)}${walkBadge}</div>`;
              }

              const num = v[3] || cerNumFromTrip(v[1]);
              const delayedDep = (L.delayMin || 0) > 0;
              const delayedArr = (L.delayMin || 0) > 0;
              const legDur = Math.max(1, Math.round(L.arr - L.dep));
              return `<div class="leg" style="--c:${routeColor(v[2], v[0])}">
                <div class="h">${hhmm(raDate(L.dep))}${delayedDep ? `<small class="sched-s">${hhmm(raDate(L.schedDep))}</small>` : ''}</div>
                <div><b>${esc(raName(L.from))}</b></div>
                <div class="tr">${lineChip(v[2], v[0])} Tren ${esc(num)} · dirección ${esc(
                  v[0] === 1 && v[4] ? v[4] : state.stName(v[5])
                )} · ${formatDuration(legDur)} ${delayBadgeHtml(live)}</div>
                <div class="h">${hhmm(raDate(L.arr))}${delayedArr ? `<small class="sched-s">${hhmm(raDate(L.schedArr))}</small>` : ''}</div>
                <div>${esc(raName(L.to))}</div>
              </div>${xferHtml}`;
            })
            .join('');

          const chips = o.legs.map(L => lineChip(RA.viajes[L.ti][2], RA.viajes[L.ti][0])).join(' <span>›</span> ');
          const crossDay = raDate(o.arr).toDateString() !== raDate(o.dep).toDateString();
          const meta = [];
          if (xf) {
            const xfText = o.legs
              .slice(0, -1)
              .map((L, j) => {
                const waitMin = Math.max(0, Math.round(o.legs[j + 1].dep - L.arr));
                return `${esc(raName(L.to))} (${formatDuration(waitMin)})`;
              })
              .join(', ');
            meta.push(`cambio en ${xfText}`);
          }
          if (plan.from.stops.length > 1) meta.push(`desde ${esc(raName(o.legs[0].from))}`);
          if (plan.to.stops.length > 1) meta.push(`hasta ${esc(raName(o.legs[o.legs.length - 1].to))}`);

          return `<div class="opt">
            <button class="sum" data-action="plan-toggle" data-idx="${i}" aria-expanded="${plan.open === i}">
              <div class="tt"><b>${dayTag(o.dep)}${hhmm(raDate(o.dep))} → ${hhmm(raDate(o.arr))}${
                crossDay ? '<small class="daytag">día sig.</small>' : ''
              }</b><span>${formatDuration(dur)} · ${xf ? xf + ' transbordo' + (xf > 1 ? 's' : '') : 'directo'}</span></div>
              <div class="ch">${chips}${meta.length ? ` <span>${meta.join(' · ')}</span>` : ''}</div>
              ${worstIssue || (!hasProblem && checked && xf ? '<span class="okm">Transbordo asegurado con los retrasos actuales</span>' : '')}
            </button>
            ${
              plan.open === i
                ? `<div class="legs">${legsHtml}</div><button class="mapgo" data-action="plan-map" data-idx="${i}">Ver en el mapa</button>`
                : ''
            }
          </div>`;
        })
        .join('') +
      '</div>';
  }

  function normalizeStoredPlace(obj) {
    if (!obj || !state.plannerIndex) return null;
    const stops = (obj.ids || []).map(id => state.plannerIndex.raAlias.get(id)).filter(i => i != null);
    if (!stops.length) return null;
    if (obj.isTown) {
      const validUrban = state.plannerIndex.poblaciones.find(
        p => p.urbanStops && p.urbanStops.length === stops.length && p.urbanStops.every((s, idx) => s === stops[idx])
      );
      if (!validUrban) {
        return { label: raName(stops[0]), stops: [stops[0]], isTown: false, migrated: true };
      }
      const nextLabel = `${validUrban.name} (todas)`;
      return { label: nextLabel, stops: validUrban.urbanStops, isTown: true, migrated: obj.label !== nextLabel };
    }
    return { label: obj.label, stops, isTown: false, migrated: false };
  }

  function renderPlanSuggestions(which) {
    plan.focus = which;
    const box = $('pSugg');
    if (!state.RA || !state.plannerIndex) {
      box.innerHTML = '';
      return;
    }
    const q = $(which === 'from' ? 'pFrom' : 'pTo').value.trim();
    const nq = norm(q);

    if (nq.length < 2) {
      plan.suggList = [];
      const parts = [];
      if (which === 'from' && navigator.geolocation) {
        parts.push('<button class="sugg-loc" data-action="plan-near">◎ Estación más cercana a mí</button>');
      }
      if (plan.recents.length) {
        parts.push(
          '<div class="recents">' +
            plan.recents
              .map(
                (r, idx) =>
                  `<button class="rchip" data-action="plan-recent" data-idx="${idx}">${esc(r.from.label)} → ${esc(r.to.label)}</button>`
              )
              .join('') +
          '</div>'
        );
      }
      box.innerHTML = parts.join('');
      return;
    }

    const hits = searchPlaces(q, state.plannerIndex);
    plan.suggList = hits;
    if (!hits.length) {
      box.innerHTML = '<p class="empty">No hay ninguna población o estación con ese nombre en Asturias.</p>';
      return;
    }
    box.innerHTML = hits
      .map((h, idx) =>
        `<button data-action="plan-pick" data-idx="${idx}"><span>${esc(h.label)}</span>${
          h.type === 'poblacion'
            ? `<span class="pob-tag">${h.count} estaciones</span>`
            : h.town
              ? `<span class="pob-tag">${esc(h.town)}</span>`
              : ''
        }</button>`
      )
      .join('');
  }

  function persistPlanOD() {
    store.set(
      'plan_od',
      JSON.stringify({
        from: plan.from
          ? { label: plan.from.label, ids: plan.from.stops.map(i => state.RA.paradas[i][0]), isTown: plan.from.isTown }
          : null,
        to: plan.to
          ? { label: plan.to.label, ids: plan.to.stops.map(i => state.RA.paradas[i][0]), isTown: plan.to.isTown }
          : null
      })
    );
  }

  function applyPlace(which, place) {
    plan[which] = place;
    $(which === 'from' ? 'pFrom' : 'pTo').value = place.label;
    persistPlanOD();
  }

  $('pSugg').addEventListener('click', ev => {
    const b = ev.target.closest('button[data-action]');
    if (!b) return;
    const act = b.dataset.action;
    if (act === 'plan-pick') {
      const hit = plan.suggList[Number(b.dataset.idx)];
      if (!hit) return;
      applyPlace(plan.focus, { label: hit.label, stops: hit.stops, isTown: hit.type === 'poblacion' });
      $('pSugg').innerHTML = '';
      plan.open = -1;
      if (plan.focus === 'from' && !plan.to) $('pTo').focus();
      else {
        $('pFrom').blur();
        $('pTo').blur();
      }
      renderPlan();
    } else if (act === 'plan-recent') {
      const r = plan.recents[Number(b.dataset.idx)];
      if (!r) return;
      const f = normalizeStoredPlace(r.from);
      const t = normalizeStoredPlace(r.to);
      if (f && t) {
        applyPlace('from', { label: f.label, stops: f.stops, isTown: f.isTown });
        applyPlace('to', { label: t.label, stops: t.stops, isTown: t.isTown });
        $('pSugg').innerHTML = '';
        plan.open = -1;
        renderPlan();
      }
    } else if (act === 'plan-near') {
      b.textContent = 'Buscando estación cercana…';
      navigator.geolocation.getCurrentPosition(
        pos => {
          const st = nearestStation(pos.coords.latitude, pos.coords.longitude, state.RA);
          if (st) {
            applyPlace('from', { label: st.name, stops: [st.idx], isTown: false });
            $('pSugg').innerHTML = '';
            plan.open = -1;
            if (!plan.to) $('pTo').focus();
            renderPlan();
          }
        },
        () => {
          b.textContent = 'No se pudo obtener tu ubicación';
        },
        { enableHighAccuracy: false, timeout: 6000 }
      );
    }
  });

  $('pResults').addEventListener('click', ev => {
    const b = ev.target.closest('button[data-action]');
    if (!b) return;
    const idx = Number(b.dataset.idx);
    if (b.dataset.action === 'plan-toggle') {
      plan.open = plan.open === idx ? -1 : idx;
      renderPlan();
    } else if (b.dataset.action === 'plan-map') {
      const o = plan.opts[idx];
      if (!o) return;
      getMapCtrl().showPlanRoute(o.legs, state.RA, routeColor);
      closeSheets();
    }
  });

  ['from', 'to'].forEach(w => {
    const el = $(w === 'from' ? 'pFrom' : 'pTo');
    el.addEventListener('input', () => {
      plan[w] = null;
      renderPlanSuggestions(w);
    });
    el.addEventListener('focus', () => {
      el.select();
      renderPlanSuggestions(w);
    });
  });

  $('pSwap').addEventListener('click', () => {
    [plan.from, plan.to] = [plan.to, plan.from];
    [$('pFrom').value, $('pTo').value] = [$('pTo').value, $('pFrom').value];
    plan.open = -1;
    renderPlan();
  });

  function setPlanNow() {
    const d = new Date();
    $('pDay').value = '0';
    $('pTime').value = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }

  $('pNow').addEventListener('click', () => {
    setPlanNow();
    plan.open = -1;
    renderPlan();
  });
  $('pMode').addEventListener('change', () => {
    plan.mode = $('pMode').value;
    plan.open = -1;
    renderPlan();
  });
  $('pDay').addEventListener('change', () => { plan.open = -1; renderPlan(); });
  $('pTime').addEventListener('change', () => { plan.open = -1; renderPlan(); });

  async function openPlan() {
    openSheet('planSheet');
    $('pResults').innerHTML = '<p class="empty">Cargando horarios…</p>';
    if (!$('pTime').value) setPlanNow();
    await state.loadRA();
    if (state.RA && state.plannerIndex) {
      populatePlanDays();
      if (plan.recents.length) {
        let changedRecents = false;
        plan.recents = plan.recents.map(r => {
          const nf = normalizeStoredPlace(r.from);
          const nt = normalizeStoredPlace(r.to);
          if (!nf || !nt) return r;
          if (nf.migrated || nt.migrated) changedRecents = true;
          return {
            from: { label: nf.label, ids: nf.stops.map(i => state.RA.paradas[i][0]), isTown: nf.isTown },
            to: { label: nt.label, ids: nt.stops.map(i => state.RA.paradas[i][0]), isTown: nt.isTown }
          };
        });
        if (changedRecents) store.set('plan_recents', JSON.stringify(plan.recents));
      }
      if (!plan.from && !plan.to) {
        try {
          const s = JSON.parse(store.get('plan_od') || '{}');
          const f = normalizeStoredPlace(s.from);
          const t = normalizeStoredPlace(s.to);
          if (f) { plan.from = { label: f.label, stops: f.stops, isTown: f.isTown }; $('pFrom').value = f.label; }
          if (t) { plan.to = { label: t.label, stops: t.stops, isTown: t.isTown }; $('pTo').value = t.label; }
          if (f?.migrated || t?.migrated) persistPlanOD();
        } catch {}
      }
      if (plan.from && plan.to) {
        $('pSugg').innerHTML = '';
      } else {
        renderPlanSuggestions(plan.focus);
      }
    }
    renderPlan();
  }

  async function planFromStation(id, which) {
    await state.loadRA();
    const i = state.plannerIndex?.raAlias?.get(id);
    if (i == null) return;
    applyPlace(which, { label: raName(i), stops: [i], isTown: false });
    plan.open = -1;
    setPlanNow();
    await openPlan();
    if (which === 'from' && !plan.to) $('pTo').focus();
  }

  $('planBtn').addEventListener('click', openPlan);

  /* ---------- Avisos ---------- */
  let alertFilter = store.get('alert_filter') || null;
  let alertOnly = null;
  const byName = (a, b) => (a === 'Otros') - (b === 'Otros') || a.localeCompare(b, 'es');

  function lineChips(a) {
    const names = new Map();
    for (const r of a.routes) {
      const ri = state.VJ?.rutaId?.[r];
      const ruta = ri != null ? state.VJ.rutas[ri] : null;
      const name = ruta?.[0] || lineFromTrip(r);
      if (name && !names.has(name.toUpperCase())) {
        names.set(name.toUpperCase(), ruta?.[2] ? '#' + ruta[2] : null);
      }
    }
    return [...names]
      .sort()
      .map(([n, c]) => `<span class="ln"${c ? chipStyle(c) : ''}>${esc(n)}</span>`)
      .join('');
  }

  function renderAlerts() {
    const alerts = state.alerts;
    const counts = {};
    alerts.forEach(a => a.nucleos.forEach(n => { counts[n] = (counts[n] || 0) + 1; }));

    // Si nunca ha elegido filtro y la zona inicial es Asturias, muestra Asturias primero si hay avisos
    if (alertFilter === null && store.get('alert_filter') === null && state.zone === 'asturias' && counts.Asturias) {
      alertFilter = 'Asturias';
    }
    if (alertFilter && !counts[alertFilter]) alertFilter = '';

    $('nucleos').innerHTML = alertOnly
      ? '<button aria-pressed="true" data-n="">Esta línea · ver todos</button>'
      : `<button aria-pressed="${!alertFilter}" data-n="">Todos ${alerts.length}</button>` +
        Object.keys(counts)
          .sort(byName)
          .map(n => `<button aria-pressed="${alertFilter === n}" data-n="${esc(n)}">${esc(n)} ${counts[n]}</button>`)
          .join('');

    const list = alerts.filter(a => (alertOnly ? alertOnly.includes(a.id) : !alertFilter || a.nucleos.has(alertFilter)));
    const groups = {};
    list.forEach(a => {
      const g = alertFilter && a.nucleos.has(alertFilter) ? alertFilter : [...a.nucleos][0];
      (groups[g] ||= []).push(a);
    });

    $('alertsList').innerHTML = list.length
      ? Object.keys(groups)
          .sort(byName)
          .map(
            g =>
              `<div class="group">${esc(g)}</div>` +
              groups[g]
                .map(
                  a => `<div class="alert">
                <div class="lines">${lineChips(a)}</div>
                <p>${esc(a.text)}</p>
                ${
                  a.start
                    ? `<time>Desde ${new Date(a.start * 1000).toLocaleString('es-ES', {
                        day: 'numeric',
                        month: 'short',
                        hour: '2-digit',
                        minute: '2-digit'
                      })}</time>`
                    : ''
                }
              </div>`
                )
                .join('')
          )
          .join('')
      : '<p class="empty">No hay avisos ahora mismo.</p>';
  }

  $('nucleos').addEventListener('click', ev => {
    const b = ev.target.closest('button');
    if (!b) return;
    alertOnly = null;
    alertFilter = b.dataset.n || '';
    store.set('alert_filter', alertFilter);
    renderAlerts();
  });

  function openAlerts(ids) {
    alertOnly = ids;
    renderAlerts();
    getMapCtrl().map.closePopup();
    openSheet('alertsSheet');
  }

  $('alertsBtn').addEventListener('click', () => {
    alertOnly = null;
    renderAlerts();
    openSheet('alertsSheet');
  });

  /* ---------- Delegación de clics en popups de Leaflet ---------- */
  function attachPopupDelegation() {
    const pane = getMapCtrl().map.getPane('popupPane');
    if (!pane) return;
    pane.addEventListener('click', ev => {
      const b = ev.target.closest('[data-action]');
      if (!b) return;
      const act = b.dataset.action;
      if (act === 'station') openStation(b.dataset.id);
      else if (act === 'fav') toggleFav(b.dataset.fk, b.dataset.num, b.dataset.kind);
      else if (act === 'fit') getMapCtrl().fitRoute();
      else if (act === 'alerts') {
        try { openAlerts(JSON.parse(b.dataset.ids || '[]')); } catch {}
      }
    });
  }

  /* ---------- Ajustes y controles superiores ---------- */
  const APP_URL = location.origin + location.pathname.replace(/index\.html$/, '');

  function syncSettingsUI() {
    document.querySelectorAll('#zoneSeg button').forEach(b => {
      b.setAttribute('aria-pressed', b.dataset.zone === state.zone ? 'true' : 'false');
    });
    document.querySelectorAll('#themeSeg button').forEach(b => {
      b.setAttribute('aria-pressed', b.dataset.theme === state.themePref ? 'true' : 'false');
    });
    const estChk = $('estPosToggle');
    if (estChk) estChk.checked = state.showEstimatedPos;
    const zBtn = $('zoneBtn');
    if (zBtn) zBtn.textContent = cfg.zones[state.zone]?.name || 'Asturias';
  }

  $('settingsBtn').addEventListener('click', () => {
    $('proxy').value = state.proxy;
    $('appUrl').textContent = APP_URL.replace(/^https?:\/\//, '');
    $('verInfo').textContent = 'Versión ' + cfg.version;
    $('datosInfo').textContent = state.VJ
      ? `Estaciones, recorridos y horarios actualizados el ${new Date(state.VJ.generado).toLocaleString('es-ES', {
          day: 'numeric',
          month: 'long',
          hour: '2-digit',
          minute: '2-digit'
        })}.`
      : 'Aún no hay estaciones ni horarios: falta que se ejecute la tarea «Actualizar datos de Renfe» en GitHub.';
    syncSettingsUI();
    openSheet('settingsSheet');
  });

  $('zoneSeg').addEventListener('click', ev => {
    const b = ev.target.closest('button[data-zone]');
    if (!b) return;
    onZoneChange(b.dataset.zone);
    syncSettingsUI();
  });

  $('zoneBtn')?.addEventListener('click', () => {
    const next = state.zone === 'asturias' ? 'espana' : 'asturias';
    onZoneChange(next);
    syncSettingsUI();
  });

  $('themeSeg').addEventListener('click', ev => {
    const b = ev.target.closest('button[data-theme]');
    if (!b) return;
    onThemeChange(b.dataset.theme);
    syncSettingsUI();
  });

  $('estPosToggle')?.addEventListener('change', ev => {
    state.setShowEstimatedPos(Boolean(ev.target.checked));
    getMapCtrl().refreshMarkers(state.matches, $('q').value.trim());
  });

  $('shareBtn').addEventListener('click', async () => {
    const data = { title: 'Trenes en Vivo', text: 'Mira dónde van los trenes de Renfe en tiempo real:', url: APP_URL };
    try {
      if (navigator.share) { await navigator.share(data); return; }
    } catch (err) {
      if (err?.name === 'AbortError') return;
    }
    try {
      await navigator.clipboard.writeText(APP_URL);
      $('shareBtn').textContent = 'Copiado';
      setTimeout(() => { $('shareBtn').textContent = 'Compartir'; }, 2000);
    } catch {
      const r = document.createRange();
      r.selectNodeContents($('appUrl'));
      getSelection().removeAllRanges();
      getSelection().addRange(r);
    }
  });

  $('save').addEventListener('click', () => {
    onProxySave($('proxy').value.trim() || cfg.proxyDefault);
    closeSheets();
    onRefresh();
  });

  $('resetProxy').addEventListener('click', () => {
    $('proxy').value = cfg.proxyDefault;
    onProxySave('');
    onRefresh();
  });

  return {
    openSheet,
    closeSheets,
    openStation,
    openPlan,
    renderStation,
    renderFavs,
    renderPlan,
    renderAlerts,
    buildPopupHtml,
    attachPopupDelegation,
    syncSettingsUI,
    focusMarker
  };
}

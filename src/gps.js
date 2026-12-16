/**
 * Contraste entre GPS, estado publicado por Renfe y estimación horaria + retraso.
 * Incluye interpolación de posición estimada y corte limpio de geometría de ruta.
 */

import { distM, segDist, trainNumber } from './utils.js';

function interpolateAlongShape(shapePts, aPt, bPt, frac) {
  if (!Array.isArray(shapePts) || shapePts.length < 2) {
    return [
      aPt[0] + frac * (bPt[0] - aPt[0]),
      aPt[1] + frac * (bPt[1] - aPt[1])
    ];
  }
  const nearestIdx = target => {
    let bestI = 0;
    let bestD = Infinity;
    for (let i = 0; i < shapePts.length; i++) {
      const d = distM(target[0], target[1], shapePts[i][0], shapePts[i][1]);
      if (d < bestD) { bestD = d; bestI = i; }
    }
    return bestI;
  };
  const ia = nearestIdx(aPt);
  const ib = nearestIdx(bPt);
  if (ia >= ib) {
    return [
      aPt[0] + frac * (bPt[0] - aPt[0]),
      aPt[1] + frac * (bPt[1] - aPt[1])
    ];
  }
  const slice = shapePts.slice(ia, ib + 1);
  const cum = [0];
  for (let i = 1; i < slice.length; i++) {
    cum.push(cum[i - 1] + distM(slice[i - 1][0], slice[i - 1][1], slice[i][0], slice[i][1]));
  }
  const total = cum[cum.length - 1];
  if (!total) return [slice[0][0], slice[0][1]];
  const targetDist = frac * total;
  for (let i = 1; i < cum.length; i++) {
    if (cum[i] >= targetDist) {
      const segLen = cum[i] - cum[i - 1];
      const localT = segLen > 0 ? (targetDist - cum[i - 1]) / segLen : 0;
      return [
        slice[i - 1][0] + localT * (slice[i][0] - slice[i - 1][0]),
        slice[i - 1][1] + localT * (slice[i][1] - slice[i - 1][1])
      ];
    }
  }
  return [slice[slice.length - 1][0], slice[slice.length - 1][1]];
}

export function scheduleEstimate(e, key, pts, ctx) {
  const { RA, raTrips, raIndex, delayOf, nowMs = Date.now() } = ctx || {};
  if (!RA || !raTrips || !raIndex || !Array.isArray(pts) || pts.length < 2) return null;

  const v = e?.vehicle;
  const tipo = key === 'ld' ? 0 : 1;
  const tripKey = tipo + '|' + (tipo === 0 ? trainNumber(e, 'ld') : (v?.trip?.tripId || ''));
  const list = raTrips.get(tripKey);
  if (!list) return null;

  const d = delayOf ? delayOf(e, key) : null;
  if (d?.cancelled) return null;

  const hasLiveDelay = d != null;
  const delayMin = hasLiveDelay ? Math.max(-2, (d.delay || 0) / 60) : 0;
  const now = nowMs / 60000 - RA.base - delayMin;

  let ev = null;
  let tripIdMatched = v?.trip?.tripId || '';
  for (const ti of list) {
    const trip = RA.viajes[ti];
    const x = trip[6];
    if (x[2] - 30 <= now && now <= x[x.length - 2] + 30) {
      ev = x;
      tripIdMatched = trip[1] || tripIdMatched;
      break;
    }
  }
  if (!ev) return null;

  const ptIdx = raI => pts.findIndex(p => raIndex(p.id) === raI);
  const shapeId = RA.tripShape?.[tripIdMatched];
  const shapePts = shapeId ? RA.shapes?.[shapeId] : null;
  const n = ev.length / 3;

  for (let k = 0; k < n; k++) {
    const arr = ev[k * 3 + 1];
    const dep = ev[k * 3 + 2];
    if (now <= dep && (k === 0 || now >= arr - 0.35)) {
      const j = ptIdx(ev[k * 3]);
      if (j < 0) return null;
      return {
        k: j,
        frac: 0,
        lat: pts[j].s[1],
        lon: pts[j].s[2],
        text: `En ${pts[j].s[0]}`,
        hasLiveDelay,
        delayMin
      };
    }
    if (k + 1 < n) {
      const nextArr = ev[(k + 1) * 3 + 1];
      const segEnd = Math.max(dep, nextArr - 0.35);
      if (now > dep && now < segEnd) {
        const a = ptIdx(ev[k * 3]);
        const b = ptIdx(ev[(k + 1) * 3]);
        if (a < 0 || b !== a + 1) return null;
        const span = Math.max(0.1, nextArr - dep);
        const frac = Math.max(0.05, Math.min(0.95, (now - dep) / span));
        const [lat, lon] = interpolateAlongShape(
          shapePts,
          [pts[a].s[1], pts[a].s[2]],
          [pts[b].s[1], pts[b].s[2]],
          frac
        );
        return {
          seg: a,
          frac,
          lat,
          lon,
          text: `Entre ${pts[a].s[0]} y ${pts[b].s[0]}`,
          hasLiveDelay,
          delayMin
        };
      }
    }
  }
  return null;
}

export function gpsCheck(e, key, track, ctx) {
  const {
    VJ,
    stInfo,
    tripInfo,
    cfg,
    nowMs = Date.now()
  } = ctx || {};

  const v = e?.vehicle;
  const p = v?.position;
  if (!p || p.latitude == null || p.longitude == null) return null;

  const gCfg = cfg?.gps || {};
  const NEAR_STATION = gCfg.nearStationM ?? 400;
  const STOP_AGREE = gCfg.stopAgreeM ?? 700;
  const MAX_SEG_DIST = gCfg.maxSegDistM ?? 3000;
  const STALE_MIN = gCfg.staleMin ?? 3;
  const FRESH_MIN = gCfg.freshMin ?? 2;
  const MAX_EST_DIFF = gCfg.maxEstDiffStops ?? 2;

  const here = [p.latitude, p.longitude];
  const info = tripInfo ? tripInfo(e, key) : null;
  const pat = info?.pat != null ? VJ?.patrones?.[info.pat] : null;
  const pts = (pat || []).map(id => ({ id, s: stInfo(id) })).filter(x => x.s && x.s[1] != null);

  let gps = null;
  if (pts.length >= 2) {
    let best = null;
    pts.forEach((x, idx) => {
      const d = distM(here[0], here[1], x.s[1], x.s[2]);
      if (!best || d < best.d) best = { d, x, idx };
    });
    if (best && best.d <= NEAR_STATION) {
      gps = { at: [best.x.id], k: best.idx, text: `En ${best.x.s[0]}` };
    } else {
      let seg = null;
      for (let i = 0; i + 1 < pts.length; i++) {
        const d = segDist(here, [pts[i].s[1], pts[i].s[2]], [pts[i + 1].s[1], pts[i + 1].s[2]]);
        if (!seg || d < seg.d) seg = { d, i };
      }
      if (seg && seg.d < MAX_SEG_DIST) {
        gps = {
          at: [pts[seg.i].id, pts[seg.i + 1].id],
          seg: seg.i,
          text: `Entre ${pts[seg.i].s[0]} y ${pts[seg.i + 1].s[0]}`
        };
      }
    }
  }
  if (!gps) return null;

  const rep = v.stopId;
  const ri = pts.findIndex(x => x.id === rep);
  let agree = true;
  if (ri >= 0) {
    if (v.currentStatus === 'STOPPED_AT') {
      const rs = pts[ri].s;
      agree = gps.k === ri || distM(here[0], here[1], rs[1], rs[2]) < STOP_AGREE;
    } else {
      agree = gps.k === ri || gps.k === ri - 1 || gps.seg === ri - 1;
    }
  }

  let ageMin = null;
  let measured = false;
  if (v.timestamp) {
    ageMin = (nowMs - Number(v.timestamp) * 1000) / 60000;
    measured = true;
  } else if (track) {
    if (track.lastMove && nowMs - track.lastMove <= 90000) {
      ageMin = (nowMs - track.lastMove) / 60000;
    } else {
      const since = track.lastMove || track.firstSeen;
      if (nowMs - track.firstSeen > 150000) ageMin = (nowMs - since) / 60000;
    }
  }
  const stale = ageMin != null && ageMin > STALE_MIN;
  const fresh = ageMin != null && ageMin <= FRESH_MIN;

  let est = scheduleEstimate(e, key, pts, { ...ctx, nowMs });
  let primary;
  if (est) {
    const gi = gps.k != null ? gps.k : gps.seg + 0.5;
    const ei = est.k != null ? est.k : est.seg + 0.5;
    const rpos = ri < 0 ? null : (v.currentStatus === 'STOPPED_AT' ? ri : ri - 0.5);
    est.match = Math.abs(gi - ei) <= 0.5;
    if (gi >= ei - 0.5) {
      primary = agree ? 'renfe' : 'gps';
    } else if (Math.abs(ei - gi) <= MAX_EST_DIFF || (rpos != null && Math.abs(ei - rpos) <= MAX_EST_DIFF)) {
      if (est.hasLiveDelay || stale) {
        primary = 'est';
      } else {
        primary = !agree && fresh ? 'gps' : 'renfe';
      }
    } else {
      est = null;
    }
  }
  if (!est) {
    primary = !agree && fresh ? 'gps' : 'renfe';
  }

  const effectivePos =
    primary === 'est' && est?.lat != null && est?.lon != null
      ? [est.lat, est.lon]
      : here;

  return {
    gps,
    disagree: !agree,
    agree,
    stale,
    fresh,
    ageMin,
    measured,
    est,
    primary,
    effectivePos
  };
}

/**
 * Divide el recorrido en tramo pasado y futuro usando la posición efectiva (no el GPS atrasado cuando manda 'est').
 */
export function splitRouteGeometry(pts, gpsLatLng, chk, stopId, currentStatus) {
  const ll = p => [p.s[1], p.s[2]];
  let idx = pts.findIndex(p => p.id === stopId);
  let stopped = currentStatus === 'STOPPED_AT';

  const src =
    chk?.primary === 'est'
      ? chk.est
      : chk?.primary === 'gps' || (chk?.gps && !chk.stale && chk.agree)
        ? chk.gps
        : null;

  if (src) {
    if (src.k != null) {
      idx = src.k;
      stopped = true;
    } else if (src.seg != null) {
      idx = src.seg + 1;
      stopped = false;
    }
  }

  const rawLat = Array.isArray(gpsLatLng) ? gpsLatLng[0] : gpsLatLng?.lat;
  const rawLon = Array.isArray(gpsLatLng) ? gpsLatLng[1] : gpsLatLng?.lng;
  const cutPoint =
    chk?.primary === 'est' && chk.est?.lat != null && chk.est?.lon != null
      ? [chk.est.lat, chk.est.lon]
      : rawLat != null && rawLon != null
        ? [rawLat, rawLon]
        : null;

  let past = [];
  let ahead = pts.map(ll);
  if (idx >= 0) {
    past = pts.slice(0, stopped ? idx + 1 : idx).map(ll);
    ahead = pts.slice(idx).map(ll);
    if (!stopped && cutPoint) {
      past.push(cutPoint);
      ahead.unshift(cutPoint);
    }
  }

  return { past, ahead, idx, stopped, cutPoint };
}

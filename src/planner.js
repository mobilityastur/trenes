/**
 * Planificador de trayectos en Asturias (directos, transbordos, enlaces a pie,
 * búsqueda por población y replanificación con retrasos en directo).
 */

import { distM, formatDuration, norm } from './utils.js';

const stripStopWords = s =>
  norm(s)
    .replace(/\b(de|del|la|las|los|el)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

export function buildPlannerIndex(ra, cfg) {
  const raAlias = new Map();
  const paradas = ra?.paradas || [];
  paradas.forEach((p, i) => {
    raAlias.set(p[0], i);
    for (const a of p[4] || []) raAlias.set(a, i);
  });

  const conns = [];
  const viajes = ra?.viajes || [];
  viajes.forEach((v, ti) => {
    const e = v[6] || [];
    for (let k = 0; k + 3 < e.length; k += 3) {
      conns.push([e[k + 2], e[k + 4], e[k], e[k + 3], ti, k / 3]);
    }
  });
  conns.sort((a, b) => a[0] - b[0] || a[1] - b[1]);

  const raTrips = new Map();
  viajes.forEach((v, ti) => {
    const k = v[0] + '|' + v[1];
    if (!raTrips.has(k)) raTrips.set(k, []);
    raTrips.get(k).push(ti);
  });

  const normNames = paradas.map(p => norm(p[1]));
  const cleanNames = paradas.map(p => stripStopWords(p[1]));

  const footpaths = new Map();
  const addFoot = (a, b, walkMin, d) => {
    if (!footpaths.has(a)) footpaths.set(a, []);
    footpaths.get(a).push({ to: b, walkMin, distM: d });
  };
  for (const fp of ra?.enlacesPie || []) {
    const [a, b, walkMin, d] = fp;
    if (a != null && b != null && a !== b) {
      addFoot(a, b, walkMin, d);
      addFoot(b, a, walkMin, d);
    }
  }

  const resolveStopList = ids => {
    const out = [];
    const seen = new Set();
    for (const sid of ids || []) {
      const idx = raAlias.get(sid);
      if (idx != null && !seen.has(idx)) {
        seen.add(idx);
        out.push(idx);
      }
    }
    return out;
  };

  const astPobs = cfg?.zones?.asturias?.poblaciones || [];
  const poblaciones = [];
  const stopTowns = new Map();
  for (const p of astPobs) {
    const stops = resolveStopList(p.stops);
    if (!stops.length) continue;
    const urbanStops = resolveStopList(p.urbanStops);
    const terms = [p.name, ...(p.aliases || [])].map(norm).filter(Boolean);
    const cleanTerms = [p.name, ...(p.aliases || [])].map(stripStopWords).filter(Boolean);
    poblaciones.push({
      name: p.name,
      normName: norm(p.name),
      cleanName: stripStopWords(p.name),
      aliases: p.aliases || [],
      normTerms: terms,
      cleanTerms,
      stops,
      urbanStops: urbanStops.length >= 2 ? urbanStops : null
    });
    for (const s of stops) {
      if (!stopTowns.has(s)) stopTowns.set(s, p.name);
    }
  }

  return {
    ra,
    raAlias,
    conns,
    raTrips,
    normNames,
    cleanNames,
    footpaths,
    poblaciones,
    stopTowns,
    _destCache: { key: '', pos: null }
  };
}

export function minTransferAt(stopIdx, ra, cfg) {
  const ast = cfg?.zones?.asturias || {};
  const canonId = ra?.paradas?.[stopIdx]?.[0];
  const specific = canonId ? ast.interchangeMinTransferMin?.[canonId] : undefined;
  return specific ?? ast.defaultMinTransferMin ?? 3;
}

export function searchPlaces(query, index) {
  if (!index?.ra) return [];
  const q = norm(query).trim();
  if (q.length < 2) return [];
  const qc = stripStopWords(query);

  const paradas = index.ra.paradas;
  const stHits = [];
  const directSet = new Set();
  for (let i = 0; i < paradas.length; i++) {
    const nn = index.normNames[i];
    const cn = index.cleanNames?.[i] || nn;
    const pNorm = nn.indexOf(q);
    const pClean = qc.length >= 3 ? cn.indexOf(qc) : -1;
    if (pNorm < 0 && pClean < 0) continue;
    const pos = pNorm >= 0 && pClean >= 0 ? Math.min(pNorm, pClean) : (pNorm >= 0 ? pNorm : pClean);
    const exact = (nn === q || (qc.length >= 3 && cn === qc)) ? 1 : 0;
    const prefix = (nn.startsWith(q) || (qc.length >= 3 && cn.startsWith(qc))) ? 1 : 0;
    directSet.add(i);
    stHits.push({
      type: 'estacion',
      label: paradas[i][1],
      stops: [i],
      count: 1,
      pos,
      exact,
      prefix,
      len: paradas[i][1].length
    });
  }
  stHits.sort((a, b) =>
    (b.exact - a.exact) ||
    (b.prefix - a.prefix) ||
    (a.pos - b.pos) ||
    (a.len - b.len)
  );

  const urbanHits = [];
  const townDiscovered = [];
  const seenTownStop = new Set(directSet);
  const matchingPobs = [];

  for (const p of index.poblaciones) {
    let bestPos = Infinity;
    for (const term of p.normTerms) {
      const pos = term.indexOf(q);
      if (pos >= 0 && pos < bestPos) bestPos = pos;
    }
    if (bestPos === Infinity && qc.length >= 3) {
      for (const term of p.cleanTerms || []) {
        const pos = term.indexOf(qc);
        if (pos >= 0 && pos < bestPos) bestPos = pos;
      }
    }
    if (bestPos < Infinity) {
      matchingPobs.push({ p, bestPos, exact: p.normName === q || (qc.length >= 3 && p.cleanName === qc) });
    }
  }
  matchingPobs.sort((a, b) => (b.exact - a.exact) || (a.bestPos - b.bestPos) || a.p.name.localeCompare(b.p.name, 'es'));

  for (const { p, bestPos, exact } of matchingPobs) {
    if (p.urbanStops) {
      urbanHits.push({
        type: 'poblacion',
        label: `${p.name} (todas)`,
        rawName: p.name,
        stops: p.urbanStops,
        count: p.urbanStops.length,
        pos: bestPos,
        exact: exact ? 1 : 0
      });
    }
    for (const s of p.stops) {
      if (!seenTownStop.has(s)) {
        seenTownStop.add(s);
        townDiscovered.push({
          type: 'estacion',
          label: paradas[s][1],
          stops: [s],
          count: 1,
          town: p.name
        });
      }
    }
  }

  const directPrimary = stHits.filter(h => h.exact || h.prefix);
  const directRest = stHits.filter(h => !h.exact && !h.prefix);

  return [...directPrimary, ...urbanHits, ...directRest, ...townDiscovered].slice(0, 8);
}

export function nearestStation(lat, lon, ra) {
  if (!ra?.paradas?.length || lat == null || lon == null) return null;
  let best = null;
  ra.paradas.forEach((p, idx) => {
    if (p[2] == null || p[3] == null) return;
    const d = distM(lat, lon, p[2], p[3]);
    if (!best || d < best.distM) best = { idx, id: p[0], name: p[1], distM: Math.round(d) };
  });
  return best;
}

function destPositions(toSet, index) {
  const key = [...toSet].join(',');
  if (index._destCache.key === key) return index._destCache.pos;
  const viajes = index.ra.viajes;
  const pos = new Int16Array(viajes.length).fill(-1);
  for (let ti = 0; ti < viajes.length; ti++) {
    const e = viajes[ti][6];
    for (let k = 0; k < e.length; k += 3) {
      if (toSet.has(e[k])) {
        pos[ti] = k / 3;
      }
    }
  }
  index._destCache = { key, pos };
  return pos;
}

function buildActiveConns(conns, t0, liveAdjust) {
  if (!liveAdjust || typeof liveAdjust.getLive !== 'function') {
    let lo = 0;
    let hi = conns.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      conns[mid][0] < t0 ? (lo = mid + 1) : (hi = mid);
    }
    return { list: conns, lo, isLiveWindow: false };
  }

  const nowRel = liveAdjust.nowRel ?? t0;
  if (t0 > nowRel + 360 || t0 < nowRel - 360) {
    let lo = 0;
    let hi = conns.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      conns[mid][0] < t0 ? (lo = mid + 1) : (hi = mid);
    }
    return { list: conns, lo, isLiveWindow: false };
  }

  const winStart = Math.min(t0, nowRel) - 90;
  const winEnd = nowRel + 360;
  let lo = 0;
  let hi = conns.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    conns[mid][0] < winStart ? (lo = mid + 1) : (hi = mid);
  }
  const cacheLive = new Map();
  const win = [];
  let maxAdjustedDep = winEnd;
  let afterIdx = conns.length;

  for (let i = lo; i < conns.length; i++) {
    const c = conns[i];
    if (c[0] > winEnd) {
      if (c[0] > maxAdjustedDep) {
        afterIdx = i;
        break;
      }
      win.push(c);
      continue;
    }
    const ti = c[4];
    let live = cacheLive.get(ti);
    if (live === undefined) {
      live = liveAdjust.getLive(ti) || null;
      cacheLive.set(ti, live);
    }
    if (live?.cancelled) continue;
    const delayMin = live ? Math.max(0, Math.round((live.delay || 0) / 60)) : 0;
    const dep = c[0] + delayMin;
    if (dep > maxAdjustedDep) maxAdjustedDep = dep;
    win.push([dep, c[1] + delayMin, c[2], c[3], ti, c[5], c[0], c[1], delayMin]);
  }
  win.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const list = afterIdx < conns.length ? win.concat(conns.slice(afterIdx)) : win;

  let wLo = 0;
  let wHi = list.length;
  while (wLo < wHi) {
    const mid = (wLo + wHi) >> 1;
    list[mid][0] < t0 ? (wLo = mid + 1) : (wHi = mid);
  }
  return { list, lo: wLo, isLiveWindow: true };
}

export function rounds(fromStops, toStops, t0, index, cfg, liveAdjust = null) {
  const ra = index.ra;
  const fromArr = Array.isArray(fromStops) ? fromStops : [fromStops];
  const toArr = Array.isArray(toStops) ? toStops : [toStops];
  const fromSet = new Set(fromArr);
  const toSet = new Set(toArr);
  const toRank = new Map(toArr.map((s, idx) => [s, idx]));

  const n = ra.paradas.length;
  const nv = ra.viajes.length;
  const INF = 1e12;
  const maxTransfers = cfg?.planner?.maxTransfers ?? 2;
  const maxWait = cfg?.planner?.maxWaitMin ?? 105;

  const destPos = destPositions(toSet, index);
  const { list: activeConns, lo } = buildActiveConns(index.conns, t0, liveAdjust);

  const res = [];
  const roundsPar = [];
  let prev = null;
  let prevPar = null;
  let bestTo = null;
  let bestScore = INF;

  const pickBestTo = cur => {
    let bt = null;
    let bs = INF;
    for (const s of toArr) {
      if (cur[s] < INF) {
        const sc = cur[s] + (toRank.get(s) || 0) * 8;
        if (sc < bs) { bs = sc; bt = s; }
      }
    }
    return { bt, bs, arr: bt != null ? cur[bt] : INF };
  };

  function getAncestors(stopIdx, roundIdx, cache) {
    if (cache.has(stopIdx)) return cache.get(stopIdx);
    const visited = new Set([stopIdx]);
    const reached = new Map();
    let s = stopIdx;
    let rr = roundIdx;
    let guard = 0;
    while (!fromSet.has(s) && guard++ < 12) {
      let pp = roundsPar[rr]?.[s];
      if (!pp) break;
      if (pp.type === 'walk') {
        visited.add(pp.from);
        reached.set(pp.from, pp.dep);
        s = pp.from;
        pp = pp.prev;
        if (!pp) break;
      }
      const c = activeConns[pp.ci];
      const ec = activeConns[pp.ei];
      const e = ra.viajes[c[4]][6];
      for (let k = ec[5]; k <= c[5] + 1; k++) visited.add(e[k * 3]);
      if (s !== stopIdx) reached.set(s, c[1]);
      s = ec[2];
      reached.set(s, fromSet.has(s) ? t0 : ec[0]);
      rr = pp.r - 1;
      if (rr < 0 && !fromSet.has(s)) break;
    }
    const val = { visited, reached };
    cache.set(stopIdx, val);
    return val;
  }

  for (let r = 0; r <= maxTransfers; r++) {
    const cur = prev ? Float64Array.from(prev) : new Float64Array(n).fill(INF);
    const par = prevPar ? prevPar.slice() : new Array(n).fill(null);
    const enter = new Int32Array(nv).fill(-1);
    const maxK = new Int32Array(nv).fill(1e9);
    const ancCache = new Map();

    let cutArr = INF;
    for (const s of toArr) if (cur[s] < cutArr) cutArr = cur[s];

    for (let ci = lo; ci < activeConns.length; ci++) {
      const c = activeConns[ci];
      if (c[0] >= cutArr + 20 || c[0] > t0 + 36 * 60) break;
      const ti = c[4];
      if (enter[ti] === -1) {
        if (fromSet.has(c[2])) {
          if (c[0] < t0) continue;
        } else {
          if (!prev) continue;
          const a = prev[c[2]];
          if (a >= INF) continue;
          const prevEntry = prevPar[c[2]];
          const reqTransfer = prevEntry?.type === 'walk' ? 2 : minTransferAt(c[2], ra, cfg);
          if (a + reqTransfer > c[0] || c[0] - a > maxWait) continue;

          // Evita transbordos redundantes y bucles que vuelven a pasar por paradas ya visitadas
          const anc = getAncestors(c[2], r - 1, ancCache);
          const e = ra.viajes[ti][6];
          const delayMin = c[8] ?? 0;
          let redundant = false;
          let kCycle = 1e9;
          for (let k = 0; k < e.length; k += 3) {
            const s = e[k];
            const kIdx = k / 3;
            if (s !== c[2] && anc.reached.has(s)) {
              const reqS = fromSet.has(s) ? 0 : minTransferAt(s, ra, cfg);
              if (e[k + 2] + delayMin >= anc.reached.get(s) + reqS) {
                redundant = true;
                break;
              }
            }
            if (kIdx > c[5] && kCycle === 1e9 && anc.visited.has(s)) {
              kCycle = kIdx;
            }
          }
          if (redundant || kCycle <= c[5] + 1) continue;
          maxK[ti] = kCycle;
        }
        enter[ti] = ci;
      }

      if (c[5] + 1 >= maxK[ti]) continue;
      if (destPos[ti] >= 0 && c[5] + 1 < destPos[ti]) continue;
      if (c[1] < cur[c[3]]) {
        cur[c[3]] = c[1];
        par[c[3]] = { type: 'ride', ci, ei: enter[ti], r };
        if (toSet.has(c[3])) {
          if (toArr.length === 1) {
            cutArr = cur[c[3]];
          } else if (cur[toArr[0]] < INF) {
            cutArr = cur[toArr[0]];
          } else {
            let minA = INF;
            for (const s of toArr) if (cur[s] < minA) minA = cur[s];
            if (minA < INF) cutArr = minA + 15;
          }
        }
      }
    }

    const picked = pickBestTo(cur);
    if (picked.bt != null && (!res.length || picked.arr < res[res.length - 1].arr)) {
      const legs = [];
      let s = picked.bt;
      let rr = r;
      let ok = true;
      let guard = 0;
      let pendingWalk = null;

      while (!fromSet.has(s) && guard++ < 12) {
        let pp = rr === r ? par[s] : roundsPar[rr]?.[s];
        if (!pp) { ok = false; break; }
        if (pp.type === 'walk') {
          pendingWalk = {
            from: pp.from,
            to: pp.to,
            walkMin: pp.walkMin,
            distM: pp.distM,
            dep: pp.dep,
            arr: pp.arr
          };
          s = pp.from;
          pp = pp.prev;
          if (!pp) { ok = false; break; }
        }
        const c = activeConns[pp.ci];
        const ec = activeConns[pp.ei];
        const leg = {
          ti: c[4],
          from: ec[2],
          to: c[3],
          dep: ec[0],
          arr: c[1],
          schedDep: ec[6] ?? ec[0],
          schedArr: c[7] ?? c[1],
          delayMin: ec[8] ?? 0,
          kFrom: ec[5],
          kTo: c[5] + 1
        };
        if (pendingWalk) {
          leg.walkAfter = pendingWalk;
          pendingWalk = null;
        }
        legs.unshift(leg);
        s = ec[2];
        rr = pp.r - 1;
        if (!fromSet.has(s) && rr < 0) { ok = false; break; }
      }
      if (ok && fromSet.has(s) && legs.length) {
        res.push({ legs, dep: legs[0].dep, arr: legs[legs.length - 1].arr });
        bestTo = picked.bt;
        bestScore = picked.bs;
      }
    }

    if (r < maxTransfers && index.footpaths.size) {
      const nextPrev = Float64Array.from(cur);
      const nextPrevPar = par.slice();
      for (const [stopIdx, list] of index.footpaths) {
        const arrStop = cur[stopIdx];
        if (arrStop >= INF || !par[stopIdx]) continue;
        for (const fp of list) {
          const walkArr = arrStop + fp.walkMin;
          if (walkArr < nextPrev[fp.to]) {
            nextPrev[fp.to] = walkArr;
            nextPrevPar[fp.to] = {
              type: 'walk',
              from: stopIdx,
              to: fp.to,
              walkMin: fp.walkMin,
              distM: fp.distM,
              dep: arrStop,
              arr: walkArr,
              prev: par[stopIdx],
              r
            };
          }
        }
      }
      roundsPar[r] = nextPrevPar;
      prev = nextPrev;
      prevPar = nextPrevPar;
    } else {
      roundsPar[r] = par;
      prev = cur;
      prevPar = par;
    }
  }
  return res;
}

export function bestJourney(fromStops, toStops, t, index, cfg, liveAdjust = null) {
  const all = rounds(fromStops, toStops, t, index, cfg, liveAdjust);
  if (!all.length) return null;
  const penalty = cfg?.planner?.transferPenaltyMin ?? 15;
  return all.reduce((b, o) =>
    o.arr + penalty * (o.legs.length - 1) < b.arr + penalty * (b.legs.length - 1) ? o : b
  );
}

export function planOptions(fromStops, toStops, t0, index, cfg, opts = {}) {
  const fromArr = Array.isArray(fromStops) ? fromStops : [fromStops];
  const fromRank = new Map(fromArr.map((s, i) => [s, i]));
  const fromSet = new Set(fromArr);
  const mode = opts.mode || 'depart';
  const liveAdjust = opts.liveAdjust || null;
  const maxOptions = cfg?.planner?.maxOptions ?? 4;

  const searchStart = mode === 'arrive' ? t0 - 210 : t0;
  const searchLimit = mode === 'arrive' ? t0 : t0 + 36 * 60;

  const out = [];
  let t = searchStart;
  for (let i = 0; i < 80 && t < searchLimit; i++) {
    if (mode === 'depart' && out.length >= maxOptions + 4) break;
    const r = bestJourney(fromArr, toStops, t, index, cfg, liveAdjust);
    if (r) {
      if (mode !== 'arrive' || r.arr <= t0) out.push(r);
      t = r.dep + 1;
      continue;
    }
    let ci = 0;
    let hi = index.conns.length;
    while (ci < hi) {
      const mid = (ci + hi) >> 1;
      index.conns[mid][0] <= t ? (ci = mid + 1) : (hi = mid);
    }
    while (ci < index.conns.length && !fromSet.has(index.conns[ci][2])) ci++;
    if (ci >= index.conns.length) break;
    t = index.conns[ci][0];
  }

  // Si hay varias paradas en una misma población, evita repetir el mismo tren en apeaderos seguidos:
  // conserva la parada de mayor prioridad en la población (index.fromRank más bajo).
  const bySig = new Map();
  for (const o of out) {
    const sig = o.legs.map(l => l.ti).join(',');
    const prev = bySig.get(sig);
    if (!prev) {
      bySig.set(sig, o);
    } else {
      const rNew = fromRank.get(o.legs[0].from) ?? 99;
      const rOld = fromRank.get(prev.legs[0].from) ?? 99;
      if (rNew < rOld) bySig.set(sig, o);
    }
  }
  const unique = [...bySig.values()];

  const keep = unique.filter(a =>
    !unique.some(b =>
      b !== a &&
      b.dep >= a.dep &&
      b.arr <= a.arr &&
      b.legs.length <= a.legs.length &&
      (b.dep > a.dep || b.arr < a.arr || b.legs.length < a.legs.length)
    )
  );

  const seen = new Set();
  const dedup = keep.filter(o => {
    const k = o.dep + '|' + o.arr;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });

  if (mode === 'arrive') {
    return dedup
      .sort((a, b) => b.arr - a.arr || b.dep - a.dep)
      .slice(0, maxOptions)
      .sort((a, b) => a.dep - b.dep);
  }
  return dedup.sort((a, b) => a.dep - b.dep).slice(0, maxOptions);
}

/**
 * Evalúa la seguridad de un transbordo teniendo en cuenta cancelaciones, enlaces a pie y retrasos.
 */
export function evaluateTransfer(legA, legB, ra, cfg, liveA, liveB) {
  if (liveA?.cancelled || liveB?.cancelled) {
    return {
      status: 'cancelled',
      wait: legB.dep - legA.arr,
      margin: 0,
      minReq: minTransferAt(legA.to, ra, cfg),
      text: liveA?.cancelled && liveB?.cancelled
        ? 'Ambos trenes cancelados'
        : liveA?.cancelled
          ? 'Primer tren cancelado'
          : 'Tren de enlace cancelado'
    };
  }

  const walk = legA.walkAfter;
  const walkMin = walk ? walk.walkMin : 0;
  const minReq = walk ? 2 : minTransferAt(legA.to, ra, cfg);

  const arrA = (legA.schedArr ?? legA.arr) + Math.max(0, liveA ? Math.round((liveA.delay || 0) / 60) : (legA.delayMin || 0));
  const depB = (legB.schedDep ?? legB.dep) + Math.max(0, liveB ? Math.round((liveB.delay || 0) / 60) : (legB.delayMin || 0));

  const wait = legB.dep - legA.arr;
  const margin = depB - arrA - walkMin;
  const hasLive = Boolean(liveA || liveB || legA.delayMin || legB.delayMin);

  if (hasLive && margin < 0) {
    const lateBy = Math.abs(Math.round(margin));
    return {
      status: 'missed',
      wait,
      margin,
      minReq,
      text: `Enlace perdido (llegas ${lateBy} min tarde)`
    };
  }
  if (hasLive && margin < minReq) {
    return {
      status: 'risk',
      wait,
      margin,
      minReq,
      text: `Con el retraso quedan ${Math.max(0, Math.round(margin))} min`
    };
  }
  return {
    status: 'ok',
    wait,
    margin,
    minReq,
    text: walk
      ? `A pie ${walkMin} min (${walk.distM} m) · espera ${formatDuration(Math.max(0, Math.round(wait - walkMin)))}`
      : `espera ${formatDuration(Math.max(0, Math.round(wait)))}`
  };
}

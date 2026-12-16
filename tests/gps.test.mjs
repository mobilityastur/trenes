import test from 'node:test';
import assert from 'node:assert/strict';

import { DEFAULT_CONFIG } from '../src/config.js';
import { gpsCheck, scheduleEstimate, splitRouteGeometry } from '../src/gps.js';
import { buildPlannerIndex } from '../src/planner.js';

function makeAstFixture() {
  // 4 estaciones consecutivas: Sandiche (0) -> Grado (1) -> Peñaflor (2) -> Vega de Anzo (3)
  const paradas = [
    ['05319', 'Sandiche', 43.42562, -6.05993, []],
    ['05317', 'Grado', 43.39454, -6.06373, []],
    ['05316', 'Peñaflor de Grado', 43.40293, -6.04539, []],
    ['05315', 'Vega de Anzo', 43.38933, -6.00568, []]
  ];
  const ST = Object.fromEntries(paradas.map(p => [p[0], [p[1], p[2], p[3]]]));
  const base = 100000;
  // Viaje 71832: sale Sandiche t=100, Grado t=106..107, Peñaflor t=112..113, Vega t=118
  const RA = {
    base,
    paradas,
    viajes: [[1, '2049X71832C7', 0, '71832', 'Oviedo', '15211', [0, 100, 100, 1, 106, 107, 2, 112, 113, 3, 118, 118]]]
  };
  const VJ = {
    rutas: [['C7', 'San Esteban - Oviedo', 'ED7D31']],
    patrones: [['05319', '05317', '05316', '05315']],
    cer: { '2049X71832C7': [0, '05319', '05315', 'Oviedo', 0] },
    cerNum: {}
  };
  const idx = buildPlannerIndex(RA, DEFAULT_CONFIG);
  return { ST, VJ, RA, idx, base };
}

test('gpsCheck prioriza estimación horaria con retraso cuando el GPS está atrasado 1-2 estaciones', () => {
  const { ST, VJ, RA, idx, base } = makeAstFixture();
  // Hora real: base + 120, retraso +10 min => hora efectiva de horario = 110 (entre Grado y Peñaflor)
  const nowMs = (base + 120) * 60000;
  const entity = {
    id: 'VP_71832',
    vehicle: {
      trip: { tripId: '2049X71832C7' },
      position: { latitude: 43.42562, longitude: -6.05993 }, // GPS atascado en Sandiche (k=0)
      currentStatus: 'STOPPED_AT',
      stopId: '05319',
      timestamp: String(Math.floor(nowMs / 1000) - 30) // timestamp reciente pero GPS atrasado
    }
  };
  const chk = gpsCheck(entity, 'cer', null, {
    VJ,
    ST,
    RA,
    raTrips: idx.raTrips,
    raIndex: id => idx.raAlias.get(id),
    delayOf: () => ({ delay: 600, cancelled: false }),
    stInfo: id => ST[id],
    tripInfo: () => ({ line: 'C7', pat: 0 }),
    cfg: DEFAULT_CONFIG,
    nowMs
  });

  assert.equal(chk.primary, 'est');
  assert.equal(chk.est.seg, 1); // entre Grado (1) y Peñaflor (2)
  assert.ok(chk.est.lat < 43.41 && chk.est.lat > 43.39);
  assert.ok(chk.effectivePos[0] !== 43.42562, 'effectivePos debe situar el icono en el tramo estimado');
});

test('gpsCheck da la razón al GPS si está en Grado dentro del margen de media estación frente a "entre Grado y Peñaflor"', () => {
  const { ST, VJ, RA, idx, base } = makeAstFixture();
  // Hora efectiva = 109 (entre Grado=107 y Peñaflor=112 => ei=1.5), GPS en Grado (gi=1 => 1 >= 1.5 - 0.5)
  const nowMs = (base + 109) * 60000;
  const entity = {
    id: 'VP_71832',
    vehicle: {
      trip: { tripId: '2049X71832C7' },
      position: { latitude: 43.39454, longitude: -6.06373 }, // GPS en Grado
      currentStatus: 'STOPPED_AT',
      stopId: '05317',
      timestamp: String(Math.floor(nowMs / 1000) - 20)
    }
  };
  const chk = gpsCheck(entity, 'cer', null, {
    VJ,
    ST,
    RA,
    raTrips: idx.raTrips,
    raIndex: id => idx.raAlias.get(id),
    delayOf: () => ({ delay: 0, cancelled: false }),
    stInfo: id => ST[id],
    tripInfo: () => ({ line: 'C7', pat: 0 }),
    cfg: DEFAULT_CONFIG,
    nowMs
  });

  assert.equal(chk.primary, 'renfe');
  assert.equal(chk.gps.text, 'En Grado');
});

test('scheduleEstimate sigue funcionando sin tripUpdate (retraso 0) y manda si GPS está congelado (stale)', () => {
  const { ST, VJ, RA, idx, base } = makeAstFixture();
  const nowMs = (base + 110) * 60000;
  const pts = VJ.patrones[0].map(id => ({ id, s: ST[id] }));
  const entity = {
    id: 'VP_71832',
    vehicle: {
      trip: { tripId: '2049X71832C7' },
      position: { latitude: 43.42562, longitude: -6.05993 },
      currentStatus: 'STOPPED_AT',
      stopId: '05319',
      timestamp: String(Math.floor(nowMs / 1000) - 300) // hace 5 min => stale
    }
  };

  const est = scheduleEstimate(entity, 'cer', pts, {
    RA,
    raTrips: idx.raTrips,
    raIndex: id => idx.raAlias.get(id),
    delayOf: () => null,
    nowMs
  });
  assert.ok(est);
  assert.equal(est.hasLiveDelay, false);

  const chk = gpsCheck(entity, 'cer', null, {
    VJ,
    ST,
    RA,
    raTrips: idx.raTrips,
    raIndex: id => idx.raAlias.get(id),
    delayOf: () => null,
    stInfo: id => ST[id],
    tripInfo: () => ({ line: 'C7', pat: 0 }),
    cfg: DEFAULT_CONFIG,
    nowMs
  });
  assert.equal(chk.stale, true);
  assert.equal(chk.primary, 'est');
});

test('splitRouteGeometry corta el recorrido en est.lat/est.lon sin pico hacia el GPS atrasado', () => {
  const { ST, VJ } = makeAstFixture();
  const pts = VJ.patrones[0].map(id => ({ id, s: ST[id] }));
  const rawGps = [43.42562, -6.05993]; // Sandiche (atrasado)
  const estPos = [43.3987, -6.0545];   // Entre Grado y Peñaflor
  const chk = {
    primary: 'est',
    est: { seg: 1, lat: estPos[0], lon: estPos[1] }
  };

  const split = splitRouteGeometry(pts, rawGps, chk, '05319', 'STOPPED_AT');
  assert.equal(split.idx, 2);
  assert.equal(split.stopped, false);
  // El último punto de past y el primero de ahead deben ser estPos, NO rawGps
  assert.deepEqual(split.past[split.past.length - 1], estPos);
  assert.deepEqual(split.ahead[0], estPos);
  assert.equal(split.ahead.some(pt => pt[0] === rawGps[0] && pt[1] === rawGps[1]), false);
});

import test from 'node:test';
import assert from 'node:assert/strict';

import { DEFAULT_CONFIG } from '../src/config.js';
import {
  buildPlannerIndex,
  evaluateTransfer,
  minTransferAt,
  planOptions,
  searchPlaces
} from '../src/planner.js';

function makePlannerFixture() {
  const cfg = structuredClone(DEFAULT_CONFIG);
  cfg.zones.asturias.poblaciones = [
    { name: 'Langreo', aliases: ['Llangréu', 'La Felguera', 'Sama'], stops: ['16008', '05426', '16009'] },
    { name: 'Gijón', aliases: ['Xixón'], stops: ['15410', '15401'] },
    { name: 'Oviedo', aliases: ['Uviéu'], stops: ['15211', '15218'] }
  ];

  // Paradas:
  // 0: Oviedo (15211)
  // 1: Llamaquique (15218)
  // 2: La Felguera C2 (16008)
  // 3: La Felguera N. C5 (05426)
  // 4: El Berrón (05509)
  // 5: Calzada (15401)
  // 6: Gijón-Sanz Crespo (15410)
  const paradas = [
    ['15211', 'Oviedo', 43.36636, -5.85484, []],
    ['15218', 'Llamaquique', 43.35883, -5.85732, []],
    ['16008', 'La Felguera', 43.30483, -5.69285, []],
    ['05426', 'La Felguera N. Langreo-N. Llangréu', 43.30546, -5.6889, []],
    ['05509', 'El Berrón', 43.38274, -5.70268, []],
    ['15401', 'Calzada de Asturias', 43.53538, -5.69715, []],
    ['15410', 'Gijón-Sanz Crespo', 43.53773, -5.67581, []]
  ];

  const base = 100000;
  // Viajes:
  // ti 0: C2 La Felguera (100) -> Oviedo (125)
  // ti 1: C1 Llamaquique (127) -> Oviedo (130) -> Calzada (156) -> Gijón-Sanz Crespo (160)
  // ti 2: C1 Oviedo (145) -> Calzada (171) -> Gijón-Sanz Crespo (175)
  // ti 3: C5 La Felguera N. (115) -> El Berrón (130) -> Gijón-Sanz Crespo (155)
  // ti 4: C1 Oviedo (190) -> Gijón-Sanz Crespo (220)
  const viajes = [
    [1, '2049X22200C2', 0, '22200', 'Oviedo', '15211', [2, 100, 100, 0, 125, 125]],
    [1, '2049X22101C1', 1, '22101', 'Gijón', '15410', [1, 127, 127, 0, 130, 130, 5, 156, 156, 6, 160, 160]],
    [1, '2049X22103C1', 1, '22103', 'Gijón', '15410', [0, 145, 145, 5, 171, 171, 6, 175, 175]],
    [1, '2049X70500C5', 2, '70500', 'Gijón', '15410', [3, 115, 115, 4, 130, 130, 6, 155, 155]],
    [1, '2049X22105C1', 1, '22105', 'Gijón', '15410', [0, 190, 190, 6, 220, 220]]
  ];

  // Enlace a pie entre La Felguera C2 (2) y La Felguera N. C5 (3): 5 min, 328 m
  const enlacesPie = [[2, 3, 5, 328]];

  const ra = { base, paradas, enlacesPie, viajes };
  const index = buildPlannerIndex(ra, cfg);
  return { cfg, ra, index };
}

test('searchPlaces encuentra poblaciones por alias asturiano y estaciones sin tildes', () => {
  const { index } = makePlannerFixture();
  const hitsTown = searchPlaces('llangreu', index);
  assert.equal(hitsTown[0].type, 'poblacion');
  assert.equal(hitsTown[0].label, 'Langreo');
  assert.deepEqual(hitsTown[0].stops, [2, 3]);

  const hitsCity = searchPlaces('gijon', index);
  assert.equal(hitsCity[0].type, 'poblacion');
  assert.equal(hitsCity[0].label, 'Gijón');
});

test('minTransferAt respeta los mínimos por intercambiador (Oviedo 5 min, El Berrón 3 min)', () => {
  const { cfg, ra } = makePlannerFixture();
  assert.equal(minTransferAt(0, ra, cfg), 5);
  assert.equal(minTransferAt(4, ra, cfg), 3);
});

test('planOptions por población prioriza estación principal de destino (Gijón-Sanz Crespo frente a Calzada) y muestra directo + transbordo', () => {
  const { cfg, index } = makePlannerFixture();
  const langreo = searchPlaces('Langreo', index)[0].stops;
  const gijon = searchPlaces('Gijón', index)[0].stops;
  const opts = planOptions(langreo, gijon, 95, index, cfg);

  assert.ok(opts.length >= 1);
  // Debe haber elegido el C5 directo (115 -> 155) llegando a Gijón-Sanz Crespo (idx 6), no Calzada (idx 5)
  const direct = opts.find(o => o.legs.length === 1);
  assert.ok(direct);
  assert.equal(direct.legs[0].from, 3);
  assert.equal(direct.legs[0].to, 6);
});

test('planOptions con población Oviedo no repite el mismo tren C1 en Llamaquique y Oviedo y llega a Sanz Crespo', () => {
  const { cfg, index } = makePlannerFixture();
  const oviedo = searchPlaces('Oviedo', index)[0].stops;
  const gijon = searchPlaces('Gijón', index)[0].stops;
  const opts = planOptions(oviedo, gijon, 120, index, cfg);

  // Tres trenes C1 distintos: ti=1 (130->160), ti=2 (145->175), ti=4 (190->220)
  assert.equal(opts.length, 3);
  assert.equal(opts[0].legs[0].from, 0); // Oviedo central, no Llamaquique
  assert.equal(opts[0].legs[0].to, 6);   // Gijón-Sanz Crespo, no Calzada
});

test('planOptions utiliza enlace a pie (enlacesPie) cuando conecta líneas distintas', () => {
  const { cfg, index } = makePlannerFixture();
  // Desde La Felguera C2 (2) hasta El Berrón (4) saliendo a las 108: camina 5 min a La Felguera N. (3) y toma C5 a las 115
  // Añadir un tren previo para que tenga que caminar tras bajar en 2:
  index.ra.viajes.push([1, '2049X22299C2', 0, '22299', 'El Entrego', '16011', [0, 90, 90, 2, 108, 108]]);
  const idx2 = buildPlannerIndex(index.ra, cfg);
  const opts = planOptions(0, 4, 85, idx2, cfg);
  assert.ok(opts.length >= 1);
  const walkTrip = opts.find(o => o.legs.some(l => l.walkAfter));
  assert.ok(walkTrip, 'Debe encontrar ruta usando el enlace a pie de La Felguera');
  assert.equal(walkTrip.legs[0].walkAfter.walkMin, 5);
});

test('planOptions en modo arrive ("Llegar antes de") filtra llegadas posteriores y ordena las últimas válidas', () => {
  const { cfg, index } = makePlannerFixture();
  const opts = planOptions(0, 6, 180, index, cfg, { mode: 'arrive' });
  assert.ok(opts.length >= 2);
  assert.ok(opts.every(o => o.arr <= 180));
  assert.equal(opts[opts.length - 1].arr, 175);
});

test('planOptions replanifica con retrasos y evita trenes cancelados', () => {
  const { cfg, index } = makePlannerFixture();
  // Sin retrasos: C2 Oviedo llega 125, C1 sale 130 (5 min justos en Oviedo).
  // Si C2 lleva +10 min de retraso, llega 135 y pierde el C1 de las 130 => debe enlazar con el C1 de las 145!
  const opts = planOptions(2, 6, 95, index, cfg, {
    liveAdjust: {
      nowRel: 95,
      getLive: ti => {
        if (ti === 0) return { delay: 600, cancelled: false }; // +10 min en C2
        if (ti === 3) return { delay: 0, cancelled: true };    // C5 directo cancelado
        return null;
      }
    }
  });
  assert.equal(opts.length, 1);
  assert.equal(opts[0].legs.length, 2);
  assert.equal(opts[0].legs[1].dep, 145);
});

test('evaluateTransfer nunca marca ok un tren cancelado y reporta enlace perdido con margen negativo', () => {
  const { cfg, ra } = makePlannerFixture();
  const legA = { from: 2, to: 0, dep: 100, arr: 125, schedDep: 100, schedArr: 125, delayMin: 0 };
  const legB = { from: 0, to: 6, dep: 130, arr: 160, schedDep: 130, schedArr: 160, delayMin: 0 };

  const cancelRes = evaluateTransfer(legA, legB, ra, cfg, { delay: 0, cancelled: true }, null);
  assert.equal(cancelRes.status, 'cancelled');

  const missedRes = evaluateTransfer(legA, legB, ra, cfg, { delay: 480, cancelled: false }, null); // +8 min -> llega 133 vs salida 130
  assert.equal(missedRes.status, 'missed');
  assert.match(missedRes.text, /3 min tarde/);

  const riskRes = evaluateTransfer(legA, legB, ra, cfg, { delay: 120, cancelled: false }, null); // +2 min -> quedan 3 min (<5 Oviedo)
  assert.equal(riskRes.status, 'risk');
  assert.match(riskRes.text, /quedan 3 min/);
});

test('planOptions conserva schedDep y schedArr reales del tramo completo cuando hay retraso en directo', () => {
  const { cfg, index } = makePlannerFixture();
  // ti 3: La Felguera N. (3) sale 115 -> El Berrón (4) 130 -> Gijón (6) llega 155. Con +8 min => 123 -> 163.
  const opts = planOptions(3, 6, 110, index, cfg, {
    liveAdjust: {
      nowRel: 110,
      getLive: ti => (ti === 3 ? { delay: 480, cancelled: false } : null)
    }
  });
  const direct = opts.find(o => o.legs.length === 1);
  assert.ok(direct);
  assert.equal(direct.legs[0].schedDep, 115);
  assert.equal(direct.legs[0].schedArr, 155);
  assert.equal(direct.legs[0].dep, 123);
  assert.equal(direct.legs[0].arr, 163);
  assert.equal(direct.legs[0].delayMin, 8);
});

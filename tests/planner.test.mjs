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
    { name: 'Langreo', aliases: ['Llangréu', 'La Felguera', 'Sama'], urbanStops: ['16008', '05426', '16009'], stops: ['16008', '05426', '16009'] },
    { name: 'Gijón', aliases: ['Xixón'], urbanStops: ['15410', '15401'], stops: ['15410', '15401'] },
    { name: 'Oviedo', aliases: ['Uviéu'], urbanStops: ['15211', '15218'], stops: ['15211', '15218', '05311'] },
    { name: 'Muros de Nalón', aliases: ['San Esteban de Pravia'], stops: ['05243', '05329'] },
    { name: 'Grado', aliases: ['Grau'], stops: ['05317'] },
    { name: 'Llanes', aliases: ['Nueva de Llanes'], stops: ['05571', '05559'] }
  ];

  // Paradas:
  // 0: Oviedo (15211)
  // 1: Llamaquique (15218)
  // 2: La Felguera C2 (16008)
  // 3: La Felguera N. C5 (05426)
  // 4: El Berrón (05509)
  // 5: Calzada (15401)
  // 6: Gijón-Sanz Crespo (15410)
  // 7: Trubia (05311)
  // 8: Grado (05317)
  // 9: Pravia (05325)
  // 10: Muros del Nalón (05243)
  // 11: San Esteban (05329)
  // 12: Llanes (05571)
  // 13: Nueva (05559)
  const paradas = [
    ['15211', 'Oviedo', 43.36636, -5.85484, []],
    ['15218', 'Llamaquique', 43.35883, -5.85732, []],
    ['16008', 'La Felguera', 43.30483, -5.69285, []],
    ['05426', 'La Felguera N. Langreo-N. Llangréu', 43.30546, -5.6889, []],
    ['05509', 'El Berrón', 43.38274, -5.70268, []],
    ['15401', 'Calzada de Asturias', 43.53538, -5.69715, []],
    ['15410', 'Gijón-Sanz Crespo', 43.53773, -5.67581, []],
    ['05311', 'Trubia', 43.34857, -5.96778, []],
    ['05317', 'Grado', 43.39454, -6.06373, []],
    ['05325', 'Pravia', 43.4909, -6.11054, []],
    ['05243', 'Muros del Nalón', 43.54297, -6.11107, []],
    ['05329', 'San Esteban', 43.55209, -6.08724, []],
    ['05571', 'Llanes', 43.42094, -4.7587, []],
    ['05559', 'Nueva', 43.44058, -4.93553, []]
  ];

  const base = 100000;
  // Viajes:
  // ti 0: C2 La Felguera (100) -> Oviedo (125)
  // ti 1: C1 Llamaquique (127) -> Oviedo (130) -> Calzada (156) -> Gijón-Sanz Crespo (160)
  // ti 2: C1 Oviedo (145) -> Calzada (171) -> Gijón-Sanz Crespo (175)
  // ti 3: C5 La Felguera N. (115) -> El Berrón (130) -> Gijón-Sanz Crespo (155)
  // ti 4: C1 Oviedo (190) -> Gijón-Sanz Crespo (220)
  // ti 5: C7 Grado (120) -> Pravia (145) -> San Esteban (160)
  // ti 6: C4 Pravia (187) -> Muros del Nalón (201)
  // ti 7: C7 Grado mañana (900) -> Pravia (925) -> San Esteban (940)
  // ti 8: C4 Pravia mañana (951) -> Muros del Nalón (964)
  const viajes = [
    [1, '2049X22200C2', 0, '22200', 'Oviedo', '15211', [2, 100, 100, 0, 125, 125]],
    [1, '2049X22101C1', 1, '22101', 'Gijón', '15410', [1, 127, 127, 0, 130, 130, 5, 156, 156, 6, 160, 160]],
    [1, '2049X22103C1', 1, '22103', 'Gijón', '15410', [0, 145, 145, 5, 171, 171, 6, 175, 175]],
    [1, '2049X70500C5', 2, '70500', 'Gijón', '15410', [3, 115, 115, 4, 130, 130, 6, 155, 155]],
    [1, '2049X22105C1', 1, '22105', 'Gijón', '15410', [0, 190, 190, 6, 220, 220]],
    [1, '2049X70530C7', 3, '70530', 'San Esteban', '05329', [8, 120, 120, 9, 145, 145, 11, 160, 160]],
    [1, '2049X70326C4', 4, '70326', 'Cudillero', '05245', [9, 187, 187, 10, 201, 201]],
    [1, '2049X70506C7', 3, '70506', 'San Esteban', '05329', [8, 900, 900, 9, 925, 925, 11, 940, 940]],
    [1, '2049X70306C4', 4, '70306', 'Cudillero', '05245', [9, 951, 951, 10, 964, 964]]
  ];

  // Enlace a pie entre La Felguera C2 (2) y La Felguera N. C5 (3): 5 min, 328 m
  const enlacesPie = [[2, 3, 5, 328]];

  const ra = { base, paradas, enlacesPie, viajes };
  const index = buildPlannerIndex(ra, cfg);
  return { cfg, ra, index };
}

test('searchPlaces prioriza estación real en concejos rurales y ofrece urbanStops solo en núcleos urbanos', () => {
  const { index } = makePlannerFixture();

  const muros = searchPlaces('Muros', index);
  assert.equal(muros[0].type, 'estacion');
  assert.equal(muros[0].label, 'Muros del Nalón');
  assert.deepEqual(muros[0].stops, [10]);
  assert.equal(muros[1].label, 'San Esteban');
  assert.equal(muros[1].town, 'Muros de Nalón');

  const murosFull = searchPlaces('Muros de Nalón', index);
  assert.equal(murosFull[0].type, 'estacion');
  assert.equal(murosFull[0].label, 'Muros del Nalón');

  const grado = searchPlaces('Grado', index);
  assert.equal(grado[0].type, 'estacion');
  assert.equal(grado[0].label, 'Grado');

  const llanes = searchPlaces('Llanes', index);
  assert.equal(llanes[0].type, 'estacion');
  assert.equal(llanes[0].label, 'Llanes');
  assert.equal(llanes.some(h => h.type === 'poblacion'), false);

  const oviedo = searchPlaces('Oviedo', index);
  assert.equal(oviedo[0].type, 'estacion');
  assert.equal(oviedo[0].label, 'Oviedo');
  assert.equal(oviedo[1].type, 'poblacion');
  assert.equal(oviedo[1].label, 'Oviedo (todas)');
  assert.equal(oviedo[1].stops.includes(7), false); // sin Trubia

  const uvieu = searchPlaces('Uviéu', index);
  assert.equal(uvieu[0].type, 'poblacion');
  assert.equal(uvieu[0].label, 'Oviedo (todas)');

  const langreo = searchPlaces('llangreu', index);
  assert.equal(langreo[0].type, 'poblacion');
  assert.equal(langreo[0].label, 'Langreo (todas)');
  assert.deepEqual(langreo[0].stops, [2, 3]);

  const gijon = searchPlaces('gijon', index);
  assert.equal(gijon[0].type, 'estacion');
  assert.equal(gijon[0].label, 'Gijón-Sanz Crespo');
  assert.equal(gijon[1].type, 'poblacion');
  assert.equal(gijon[1].label, 'Gijón (todas)');
});

test('minTransferAt respeta los mínimos por intercambiador (Oviedo 5 min, El Berrón 3 min)', () => {
  const { cfg, ra } = makePlannerFixture();
  assert.equal(minTransferAt(0, ra, cfg), 5);
  assert.equal(minTransferAt(4, ra, cfg), 3);
});

test('planOptions por población prioriza estación principal de destino (Gijón-Sanz Crespo frente a Calzada) y muestra directo + transbordo', () => {
  const { cfg, index } = makePlannerFixture();
  const langreo = searchPlaces('Langreo', index).find(h => h.type === 'poblacion').stops;
  const gijon = searchPlaces('Gijón', index).find(h => h.type === 'poblacion').stops;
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
  const oviedo = searchPlaces('Oviedo', index).find(h => h.type === 'poblacion').stops;
  const gijon = searchPlaces('Gijón', index).find(h => h.type === 'poblacion').stops;
  const opts = planOptions(oviedo, gijon, 120, index, cfg);

  // Tres trenes C1 distintos: ti=1 (130->160), ti=2 (145->175), ti=4 (190->220)
  assert.equal(opts.length, 3);
  assert.equal(opts[0].legs[0].from, 0); // Oviedo central, no Llamaquique
  assert.equal(opts[0].legs[0].to, 6);   // Gijón-Sanz Crespo, no Calzada
});

test('Grado -> Muros del Nalón con liveAdjust mantiene el transbordo en Pravia hoy y al día siguiente', () => {
  const { cfg, index } = makePlannerFixture();
  const grado = searchPlaces('Grado', index)[0].stops;
  const muros = searchPlaces('Muros de Nalón', index)[0].stops;
  const opts = planOptions(grado, muros, 100, index, cfg, {
    liveAdjust: { nowRel: 100, getLive: () => null }
  });
  assert.equal(opts.length, 2);
  assert.equal(opts[0].legs.length, 2);
  assert.equal(opts[0].legs[0].to, 9); // Pravia
  assert.equal(opts[0].legs[1].dep, 187);
  assert.equal(opts[1].legs[0].dep, 900); // enlace del día siguiente sin truncar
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

test('planOptions evita bucles Pravia -> Piedras Blancas -> Pravia y enlaza directo en Pravia con maxWait 105', () => {
  const cfg = JSON.parse(JSON.stringify(DEFAULT_CONFIG));
  const paradas = [
    ['05317', 'Grado', 43.39454, -6.06373, []],
    ['05325', 'Pravia', 43.4909, -6.11054, []],
    ['05227', 'Piedras Blancas', 43.55656, -5.97555, []],
    ['05243', 'Muros del Nalón', 43.54297, -6.11107, []]
  ];
  // 10:50=650, 11:15=675, 11:54=714, 12:19=739, 12:23=743, 12:51=771, 13:04=784
  const viajes = [
    [1, '2058V70514C7', 0, '70514', 'San Esteban', '05329', [0, 650, 650, 1, 675, 675]],
    [1, '2058V70309C4', 1, '70309', 'Gijón', '15410', [1, 714, 714, 2, 739, 739]],
    [1, '2058V70312C4', 1, '70312', 'Cudillero', '05245', [2, 743, 743, 1, 766, 771, 3, 784, 784]]
  ];
  const ra = { base: 100000, paradas, enlacesPie: [], viajes };
  const idx = buildPlannerIndex(ra, cfg);

  const opts105 = planOptions(0, 3, 642, idx, cfg);
  assert.equal(opts105.length, 1);
  assert.equal(opts105[0].legs.length, 2);
  assert.equal(opts105[0].legs[0].to, 1);   // Pravia
  assert.equal(opts105[0].legs[1].from, 1); // Pravia -> Muros, sin Piedras Blancas

  // Incluso bajando maxWaitMin a 60, JAMÁS debe inventar el bucle ida y vuelta por Piedras Blancas
  const cfg60 = JSON.parse(JSON.stringify(cfg));
  cfg60.planner.maxWaitMin = 60;
  const opts60 = planOptions(0, 3, 642, idx, cfg60);
  assert.equal(opts60.length, 0);
});

test('planOptions evita transbordos redundantes (Oviedo -> Colloto -> mismo Regional a Llanes)', () => {
  const cfg = JSON.parse(JSON.stringify(DEFAULT_CONFIG));
  cfg.planner.maxWaitMin = 60;
  const paradas = [
    ['05317', 'Grado', 43.39454, -6.06373, []],
    ['15211', 'Oviedo', 43.36636, -5.85484, []],
    ['05505', 'Colloto', 43.37951, -5.79237, []],
    ['05571', 'Llanes', 43.42094, -4.7587, []]
  ];
  // C7 Grado(100)->Oviedo(148); C6 Oviedo(196)->Colloto(204); Regional Oviedo(229)->Colloto(244)->Llanes(400)
  const viajes = [
    [1, 'C7', 0, '1', 'Oviedo', '15211', [0, 100, 100, 1, 148, 148]],
    [1, 'C6', 1, '2', 'Nava', '05523', [1, 196, 196, 2, 204, 204]],
    [0, 'REG', 2, '3', 'Santander', '05571', [1, 229, 229, 2, 244, 244, 3, 400, 400]]
  ];
  const ra = { base: 100000, paradas, enlacesPie: [], viajes };
  const idx = buildPlannerIndex(ra, cfg);

  const opts60 = planOptions(0, 3, 95, idx, cfg);
  assert.equal(opts60.length, 0);

  const opts105 = planOptions(0, 3, 95, idx, DEFAULT_CONFIG);
  assert.equal(opts105.length, 1);
  assert.equal(opts105[0].legs.length, 2);
  assert.equal(opts105[0].legs[0].to, 1);
  assert.equal(opts105[0].legs[1].from, 1); // Directo en Oviedo, no en Colloto
});

test('evaluateTransfer formatea esperas largas en horas y minutos', () => {
  const { cfg, ra } = makePlannerFixture();
  const legA = { from: 0, to: 1, dep: 650, arr: 675, schedDep: 650, schedArr: 675, delayMin: 0 };
  const legB = { from: 1, to: 3, dep: 771, arr: 784, schedDep: 771, schedArr: 784, delayMin: 0 };
  const res = evaluateTransfer(legA, legB, ra, cfg, null, null);
  assert.equal(res.status, 'ok');
  assert.equal(res.text, 'espera 1 h 36 min');
});

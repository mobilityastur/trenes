import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
  cerNumFromTrip,
  contrastColor,
  delayBadgeHtml,
  delaySeverity,
  distM,
  esc,
  extractPlatform,
  lineFromTrip,
  norm,
  segDistProj
} from '../src/utils.js';

test('norm elimina tildes y pasa a minúsculas', () => {
  assert.equal(norm('Gijón-Sanz Crespo'), 'gijon-sanz crespo');
  assert.equal(norm('Llangréu · Uviéu · Ávila'), 'llangreu · uvieu · avila');
});

test('esc escapa HTML peligroso', () => {
  assert.equal(esc('<script>"&\'</script>'), '&lt;script&gt;&quot;&amp;&#39;&lt;/script&gt;');
});

test('contrastColor devuelve texto oscuro sobre fondos claros como C5 (#C4D600) y blanco sobre #EC3541', () => {
  assert.equal(contrastColor('#C4D600'), '#14181f');
  assert.equal(contrastColor('C4D600'), '#14181f');
  assert.equal(contrastColor('#EC3541'), '#ffffff');
  assert.equal(contrastColor('#009746'), '#ffffff');
  assert.equal(contrastColor('#E93CAC'), '#ffffff');
});

test('extractPlatform extrae vía desde etiquetas de Renfe', () => {
  assert.equal(extractPlatform('C1-22125-PLATF.(5)'), '5');
  assert.equal(extractPlatform('TREN VIA 2B'), '2B');
  assert.equal(extractPlatform('22125'), '');
});

test('delaySeverity diferencia puntual (<=0), leve (1-4), moderado (5-14), grave (>=15) y cancelado', () => {
  assert.equal(delaySeverity(null), null);
  assert.equal(delaySeverity({ delay: 0, cancelled: false }), 'ontime');
  assert.equal(delaySeverity({ delay: -60, cancelled: false }), 'ontime');
  assert.equal(delaySeverity({ delay: 120, cancelled: false }), 'minor');
  assert.equal(delaySeverity({ delay: 240, cancelled: false }), 'minor');
  assert.equal(delaySeverity({ delay: 300, cancelled: false }), 'warn');
  assert.equal(delaySeverity({ delay: 900, cancelled: false }), 'bad');
  assert.equal(delaySeverity({ delay: 0, cancelled: true }), 'cancelled');

  assert.match(delayBadgeHtml({ delay: 180, cancelled: false }), /class="badge minor"/);
  assert.match(delayBadgeHtml({ delay: 0, cancelled: false }), /class="badge">Puntual/);
});

test('cerNumFromTrip y lineFromTrip extraen número y línea', () => {
  assert.equal(cerNumFromTrip('2049X22125C1'), '22125');
  assert.equal(lineFromTrip('2049X70253C4'), 'C4');
  assert.equal(lineFromTrip('2049X12345C5a'), 'C5A');
});

test('distM y segDistProj calculan distancias y proyección en segmento', () => {
  const d = distM(43.36636, -5.85484, 43.35883, -5.85732);
  assert.ok(d > 800 && d < 920);
  const proj = segDistProj([43.362, -5.856], [43.366, -5.855], [43.358, -5.857]);
  assert.ok(proj.t > 0.3 && proj.t < 0.7);
  assert.ok(proj.dist < 100);
});

test('config.json, src/config.js y sw.js mantienen versiones sincronizadas', () => {
  const cfg = JSON.parse(fs.readFileSync(new URL('../config.json', import.meta.url), 'utf8'));
  const cfgJs = fs.readFileSync(new URL('../src/config.js', import.meta.url), 'utf8');
  const sw = fs.readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  const m = sw.match(/const VERSION = 'trenes-([^']+)'/);
  const mJs = cfgJs.match(/version:\s*'([^']+)'/);
  assert.ok(m, 'sw.js debe declarar VERSION');
  assert.ok(mJs, 'src/config.js debe declarar version');
  assert.equal(m[1], cfg.version);
  assert.equal(mJs[1], cfg.version);
});

test('index.html carga Leaflet desde jsDelivr y registra sw.js de inmediato', () => {
  const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /https:\/\/cdn\.jsdelivr\.net\/npm\/leaflet@1\.9\.4\/dist\/leaflet\.css/);
  assert.match(html, /https:\/\/cdn\.jsdelivr\.net\/npm\/leaflet@1\.9\.4\/dist\/leaflet\.js/);
  assert.doesNotMatch(html, /https:\/\/unpkg\.com\/leaflet/);
  assert.match(html, /navigator\.serviceWorker\.register\('sw\.js'\)/);
});

test('sw.js protege primeroCache contra respuestas opaque en modo cors y src/config.js evita structuredClone', () => {
  const sw = fs.readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  const cfgJs = fs.readFileSync(new URL('../src/config.js', import.meta.url), 'utf8');
  assert.match(sw, /req\.mode === 'cors' && hit\.type === 'opaque'/);
  assert.match(sw, /cdn\\\.jsdelivr\\\.net/);
  assert.doesNotMatch(cfgJs, /structuredClone/);
});

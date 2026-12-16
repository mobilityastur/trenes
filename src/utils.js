/**
 * Utilidades puras compartidas entre la app y los tests.
 */

export const esc = s =>
  String(s ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[c]));

export const norm = s =>
  String(s ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

export const hhmm = d =>
  d instanceof Date && !Number.isNaN(d.getTime())
    ? d.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })
    : '—';

export function formatDuration(mins) {
  const m = Math.max(0, Math.round(mins));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return rem ? `${h} h ${rem} min` : `${h} h`;
}

export function distM(a1, o1, a2, o2) {
  const dy = (a1 - a2) * 111320;
  const dx = (o1 - o2) * 111320 * Math.cos((a1 * Math.PI) / 180);
  return Math.hypot(dx, dy);
}

/**
 * Proyección plana de p=[lat,lon] sobre el segmento a->b.
 * Devuelve { dist, t, lat, lon }.
 */
export function segDistProj(p, a, b) {
  const k = Math.cos((p[0] * Math.PI) / 180) * 111320;
  const K = 111320;
  const ax = (a[1] - p[1]) * k;
  const ay = (a[0] - p[0]) * K;
  const bx = (b[1] - p[1]) * k;
  const by = (b[0] - p[0]) * K;
  const dx = bx - ax;
  const dy = by - ay;
  const L2 = dx * dx + dy * dy;
  const t = L2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L2)) : 0;
  return {
    dist: Math.hypot(ax + t * dx, ay + t * dy),
    t,
    lat: a[0] + t * (b[0] - a[0]),
    lon: a[1] + t * (b[1] - a[1])
  };
}

export function segDist(p, a, b) {
  return segDistProj(p, a, b).dist;
}

/**
 * Calcula un color de texto legible ('#14181f' o '#ffffff') para un fondo hexadecimal.
 */
export function contrastColor(hex) {
  if (!hex) return '#ffffff';
  let h = String(hex).trim().replace(/^#/, '');
  if (h.length === 3) h = h.split('').map(c => c + c).join('');
  if (!/^[0-9a-fA-F]{6}$/.test(h)) return '#ffffff';
  const toLin = c => {
    const v = parseInt(c, 16) / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  const L = 0.2126 * toLin(h.slice(0, 2)) + 0.7152 * toLin(h.slice(2, 4)) + 0.0722 * toLin(h.slice(4, 6));
  return L > 0.30 ? '#14181f' : '#ffffff';
}

export function extractPlatform(label) {
  if (!label) return '';
  const m = String(label).match(/PLATF\.\(([^)]+)\)/i) || String(label).match(/\b(?:VIA|VÍA|ANDEN|ANDÉN)\s*([0-9A-Z]+)\b/i);
  return m ? m[1].trim() : '';
}

export function cerNumFromTrip(trip) {
  const m = String(trip || '').match(/^\d+[A-Z](\d{3,6})/);
  return m ? m[1].replace(/^0+/, '') : '';
}

export function lineFromTrip(t) {
  const m = String(t || '').match(/(C\d+[a-z]?|R\d+[a-z]?|T\d+)$/i);
  return m ? m[1].toUpperCase() : '';
}

export function trainNumber(e, key) {
  const v = e?.vehicle || {};
  const label = v.vehicle?.label || v.vehicle?.id || '';
  const trip = v.trip?.tripId || '';
  if (key === 'ld') return (label || trip.slice(0, 5)).replace(/^0+/, '') || '?';
  return cerNumFromTrip(trip) || (label.match(/(\d{4,6})/) || [])[1] || label || '?';
}

export function favKeyOf(e, key) {
  return key === 'ld'
    ? 'l:' + trainNumber(e, 'ld')
    : 'c:' + (e?.vehicle?.trip?.tripId || '').slice(0, 2) + '|' + trainNumber(e, 'cer');
}

export function delaySeverity(d) {
  if (!d) return null;
  if (d.cancelled) return 'cancelled';
  const mins = Math.round((d.delay || 0) / 60);
  if (mins <= 0) return 'ontime';
  if (mins < 5) return 'minor';
  if (mins < 15) return 'warn';
  return 'bad';
}

export function delayBadgeHtml(d) {
  const sev = delaySeverity(d);
  if (!sev) return '';
  if (sev === 'cancelled') return '<span class="badge bad">Cancelado</span>';
  if (sev === 'ontime') return '<span class="badge">Puntual</span>';
  const mins = Math.round((d.delay || 0) / 60);
  const cls = sev === 'bad' ? ' bad' : sev === 'warn' ? ' warn' : ' minor';
  return `<span class="badge${cls}">+${mins} min</span>`;
}

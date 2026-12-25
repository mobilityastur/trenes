// Trenes en Vivo · service worker
// Guarda la app para que abra rápido y funcione sin conexión (con timeout en red lenta).
const VERSION = 'trenes-2.0.3';
const BASICOS = [
  './',
  'index.html',
  'styles.css',
  'config.json',
  'manifest.webmanifest',
  'icono-180.png',
  'icono-192.png',
  'icono-512.png',
  'src/app.js',
  'src/api.js',
  'src/config.js',
  'src/delays.js',
  'src/gps.js',
  'src/map.js',
  'src/planner.js',
  'src/ui.js',
  'src/utils.js'
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(BASICOS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(ks => Promise.all(ks.filter(k => k !== VERSION).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

async function trimSalidasCache(cache) {
  const keys = await cache.keys();
  const salidas = keys.filter(r => r.url.includes('/datos/salidas/'));
  if (salidas.length > 60) {
    await Promise.all(salidas.slice(0, salidas.length - 60).map(r => cache.delete(r)));
  }
}

async function networkWithTimeout(req, timeoutMs = 3500) {
  const cache = await caches.open(VERSION);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(req, { cache: 'no-cache', signal: ctrl.signal });
    clearTimeout(timer);
    if (r.ok) {
      await cache.put(req, r.clone());
      if (req.url.includes('/datos/salidas/')) trimSalidasCache(cache);
    }
    return r;
  } catch {
    clearTimeout(timer);
    return (
      (await cache.match(req, { ignoreSearch: true })) ||
      (req.mode === 'navigate' ? cache.match('index.html') : Response.error())
    );
  }
}

async function primeroCache(req) {
  const cache = await caches.open(VERSION);
  const hit = await cache.match(req);
  if (hit && !(req.mode === 'cors' && hit.type === 'opaque')) return hit;
  const r = await fetch(req);
  if (r.ok || (r.type === 'opaque' && req.mode !== 'cors')) cache.put(req, r.clone());
  return r;
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // Datos en vivo y mapas: siempre de la red, sin cachear en el SW
  if (
    url.hostname.endsWith('renfe.com') ||
    url.hostname.endsWith('workers.dev') ||
    url.hostname.endsWith('openstreetmap.org') ||
    url.hostname.endsWith('arcgisonline.com')
  ) return;

  // La app y sus horarios: red con timeout para no bloquear en túneles/baja cobertura
  if (url.origin === location.origin) {
    e.respondWith(url.pathname.match(/\.(png|webmanifest)$/) ? primeroCache(req) : networkWithTimeout(req));
    return;
  }

  // Librería del mapa y tipografías: se guardan la primera vez
  if (/cdn\.jsdelivr\.net|unpkg\.com|fonts\.(googleapis|gstatic)\.com/.test(url.hostname)) {
    e.respondWith(primeroCache(req));
  }
});

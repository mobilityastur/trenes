const ALLOWED_PREFIX = 'https://gtfsrt.renfe.com/';
const CACHE_TTL_SEC = 15;

const FEEDS = {
  posLd: ALLOWED_PREFIX + 'vehicle_positions_LD.json',
  posCer: ALLOWED_PREFIX + 'vehicle_positions.json',
  tuLd: ALLOWED_PREFIX + 'trip_updates_LD.json',
  tuCer: ALLOWED_PREFIX + 'trip_updates.json',
  alerts: ALLOWED_PREFIX + 'alerts.json'
};

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type'
};

function jsonResponse(body, status = 200, extraHeaders = {}) {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': `public, max-age=${CACHE_TTL_SEC}, s-maxage=${CACHE_TTL_SEC}`,
      ...CORS_HEADERS,
      ...extraHeaders
    }
  });
}

async function fetchFeed(url) {
  const r = await fetch(url, {
    headers: { 'User-Agent': 'trenes-en-vivo-worker/2.0' }
  });
  if (!r.ok) throw new Error(`Upstream HTTP ${r.status}`);
  return r.text();
}

async function handleLiveBatch(request, ctx) {
  const cache = caches.default;
  const cacheKey = new Request(new URL('/live.json', request.url).toString(), { method: 'GET' });
  const cached = await cache.match(cacheKey);
  if (cached) return cached;

  const entries = Object.entries(FEEDS);
  const results = await Promise.allSettled(entries.map(([, url]) => fetchFeed(url)));
  const out = { fetchedAt: new Date().toISOString() };
  entries.forEach(([k], idx) => {
    if (results[idx].status === 'fulfilled') {
      try {
        out[k] = JSON.parse(results[idx].value);
      } catch {
        out[k] = null;
      }
    } else {
      out[k] = null;
    }
  });

  const resp = jsonResponse(out, 200, { 'X-Cache': 'MISS' });
  ctx.waitUntil(cache.put(cacheKey, resp.clone()));
  return resp;
}

async function handleProxy(targetUrl, request, ctx) {
  if (!targetUrl.startsWith(ALLOWED_PREFIX)) {
    return jsonResponse({ error: 'Destino no permitido. Solo se admite gtfsrt.renfe.com.' }, 403, {
      'Cache-Control': 'no-store'
    });
  }

  const cache = caches.default;
  const cacheKey = new Request(request.url, { method: 'GET' });
  const cached = await cache.match(cacheKey);
  if (cached) return cached;

  try {
    const text = await fetchFeed(targetUrl);
    const resp = jsonResponse(text, 200, { 'X-Cache': 'MISS' });
    ctx.waitUntil(cache.put(cacheKey, resp.clone()));
    return resp;
  } catch (err) {
    return jsonResponse({ error: err?.message || 'Error consultando Renfe' }, 502, {
      'Cache-Control': 'no-store'
    });
  }
}

export default {
  async fetch(request, env, ctx) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }
    if (request.method !== 'GET') {
      return jsonResponse({ error: 'Método no permitido' }, 405, { 'Cache-Control': 'no-store' });
    }

    const url = new URL(request.url);
    if (url.pathname === '/live.json') {
      return handleLiveBatch(request, ctx);
    }

    const target = url.searchParams.get('url');
    if (target) {
      return handleProxy(target, request, ctx);
    }

    return jsonResponse({
      service: 'trenes-en-vivo-proxy',
      endpoints: ['/?url=https://gtfsrt.renfe.com/...', '/live.json']
    });
  }
};

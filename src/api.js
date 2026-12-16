/**
 * Cliente de red con control de concurrencia (AbortController + inFlight),
 * descarga selectiva según capas activas y soporte opcional para endpoint agregado.
 */

const R = 'https://gtfsrt.renfe.com/';
export const FEEDS = {
  posLd: R + 'vehicle_positions_LD.json',
  posCer: R + 'vehicle_positions.json',
  tuLd: R + 'trip_updates_LD.json',
  tuCer: R + 'trip_updates.json',
  alerts: R + 'alerts.json'
};

export function createFeedClient({ getProxy, getBatchUrl }) {
  let controller = null;
  let inFlight = false;

  async function fetchJson(url, signal) {
    const proxy = getProxy();
    const target = proxy ? proxy + encodeURIComponent(url) : url;
    const r = await fetch(target, { cache: 'no-store', signal });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.json();
  }

  async function fetchFeeds({ showLd, showCer, withAlerts }) {
    if (inFlight && controller) {
      controller.abort();
    }
    controller = new AbortController();
    inFlight = true;
    const { signal } = controller;

    try {
      const batchUrl = getBatchUrl?.();
      if (batchUrl) {
        try {
          const r = await fetch(batchUrl, { cache: 'no-store', signal });
          if (r.ok) {
            const payload = await r.json();
            return {
              posLd: showLd ? payload.posLd || null : null,
              tuLd: showLd ? payload.tuLd || null : null,
              posCer: showCer ? payload.posCer || null : null,
              tuCer: showCer ? payload.tuCer || null : null,
              alerts: withAlerts ? payload.alerts || null : null,
              aborted: false
            };
          }
        } catch (err) {
          if (err?.name === 'AbortError') return { aborted: true };
        }
      }

      const keys = [];
      if (showLd) keys.push('posLd', 'tuLd');
      if (showCer) keys.push('posCer', 'tuCer');
      if (withAlerts) keys.push('alerts');
      if (!keys.length) return { aborted: false };

      const res = await Promise.allSettled(keys.map(k => fetchJson(FEEDS[k], signal)));
      if (signal.aborted) return { aborted: true };

      const got = { aborted: false };
      keys.forEach((k, i) => {
        got[k] = res[i].status === 'fulfilled' ? res[i].value : null;
      });
      return got;
    } catch (err) {
      if (err?.name === 'AbortError') return { aborted: true };
      throw err;
    } finally {
      inFlight = false;
    }
  }

  return { fetchFeeds };
}

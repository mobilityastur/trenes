/**
 * Configuración centralizada y valores por defecto (compatible con config.json).
 */

export const DEFAULT_CONFIG = {
  version: '2.0.3',
  proxyDefault: 'https://trenes.navamar2002.workers.dev/?url=',
  liveBatchUrl: '',
  refreshMs: 20000,
  dataWindowDays: 4,
  defaultZone: 'asturias',
  zones: {
    asturias: {
      name: 'Asturias',
      nucleo: '20',
      center: [43.38, -5.82],
      zoom: 10,
      bbox: { minLat: 42.85, maxLat: 43.70, minLon: -7.20, maxLon: -4.50 },
      dataFile: 'datos/rutas-asturias.json',
      mergeRadiusM: 250,
      footpathMaxM: 650,
      walkSpeedMpm: 70,
      defaultMinTransferMin: 3,
      interchangeMinTransferMin: {
        '15211': 5,
        '15410': 5,
        '16403': 4,
        '05509': 3,
        '05325': 3
      },
      poblaciones: []
    },
    espana: {
      name: 'Toda España',
      nucleo: null,
      center: [40.2, -3.7],
      zoom: 6
    }
  },
  gps: {
    nearStationM: 400,
    stopAgreeM: 700,
    maxSegDistM: 3000,
    moveThresholdM: 30,
    staleMin: 3,
    freshMin: 2,
    maxEstDiffStops: 2
  },
  planner: {
    maxTransfers: 2,
    maxWaitMin: 105,
    transferPenaltyMin: 15,
    maxOptions: 4
  }
};

const cloneDefault = () => JSON.parse(JSON.stringify(DEFAULT_CONFIG));

export function mergeConfig(raw) {
  if (!raw || typeof raw !== 'object') return cloneDefault();
  const out = cloneDefault();
  if (raw.version) out.version = raw.version;
  if (raw.proxyDefault) out.proxyDefault = raw.proxyDefault;
  if (typeof raw.liveBatchUrl === 'string') out.liveBatchUrl = raw.liveBatchUrl;
  if (raw.refreshMs) out.refreshMs = raw.refreshMs;
  if (raw.dataWindowDays) out.dataWindowDays = raw.dataWindowDays;
  if (raw.defaultZone && raw.zones?.[raw.defaultZone]) out.defaultZone = raw.defaultZone;
  if (raw.zones) {
    for (const [k, v] of Object.entries(raw.zones)) {
      out.zones[k] = { ...(out.zones[k] || {}), ...v };
    }
  }
  if (raw.gps) out.gps = { ...out.gps, ...raw.gps };
  if (raw.planner) out.planner = { ...out.planner, ...raw.planner };
  return out;
}

export async function loadConfig() {
  try {
    const r = await fetch('config.json', { cache: 'no-cache' });
    if (!r.ok) return cloneDefault();
    return mergeConfig(await r.json());
  } catch {
    return cloneDefault();
  }
}

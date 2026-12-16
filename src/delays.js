/**
 * Procesamiento de retrasos y cancelaciones desde TripUpdates GTFS-RT.
 */

export function selectActiveStopUpdate(stus, nowSec) {
  if (!Array.isArray(stus) || !stus.length) return null;
  let lastTimed = null;
  for (const stu of stus) {
    const t = Number(stu?.arrival?.time || stu?.departure?.time || 0);
    if (t > 0) {
      if (t >= nowSec - 60) return stu;
      lastTimed = stu;
    }
  }
  return lastTimed || stus[0];
}

export function parseTripUpdates(data, isLd, nowSec = Date.now() / 1000) {
  const trips = new Map();
  const nums = new Map();

  for (const x of data?.entity || []) {
    const tu = x?.tripUpdate;
    const tid = tu?.trip?.tripId;
    if (!tid) continue;

    const stus = tu.stopTimeUpdate;
    const activeStu = selectActiveStopUpdate(stus, nowSec);
    const delay = tu.delay ?? activeStu?.arrival?.delay ?? activeStu?.departure?.delay ?? 0;
    const cancelled = tu.trip.scheduleRelationship === 'CANCELED' || /^TUCANCEL/.test(x.id || '');
    const nextStopId = activeStu?.stopId || null;
    const nextTime = Number(activeStu?.arrival?.time || activeStu?.departure?.time || 0) || null;
    const w = tu.vehicle?.wheelchairAccessible;
    const wheelchair = w === 'WHEELCHAIR_ACCESSIBLE' ? true : w === 'WHEELCHAIR_INACCESSIBLE' ? false : null;

    const entry = {
      delay: Number(delay) || 0,
      cancelled,
      nextStopId,
      nextTime,
      wheelchair
    };
    trips.set(tid, entry);
    if (isLd) {
      const numKey = tid.slice(0, 5).replace(/^0+/, '');
      if (numKey) nums.set(numKey, entry);
    }
  }

  return { trips, nums };
}

export function mergeTripUpdates(data, isLd, delays, delaysNum, nowSec = Date.now() / 1000) {
  const { trips, nums } = parseTripUpdates(data, isLd, nowSec);
  for (const [k, v] of trips) delays.set(k, v);
  for (const [k, v] of nums) delaysNum.set(k, v);
}

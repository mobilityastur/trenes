import test from 'node:test';
import assert from 'node:assert/strict';

import { parseTripUpdates, selectActiveStopUpdate } from '../src/delays.js';

test('selectActiveStopUpdate ignora paradas pasadas y elige la parada actual/futura', () => {
  const nowSec = 10000;
  const stus = [
    { stopId: 'A', arrival: { delay: 60, time: '9000' } },
    { stopId: 'B', arrival: { delay: 300, time: '10120' } },
    { stopId: 'C', arrival: { delay: 420, time: '10500' } }
  ];
  const picked = selectActiveStopUpdate(stus, nowSec);
  assert.equal(picked.stopId, 'B');
  assert.equal(picked.arrival.delay, 300);
});

test('parseTripUpdates usa el stopTimeUpdate activo cuando falta tu.delay y detecta cancelados', () => {
  const nowSec = 10000;
  const feed = {
    entity: [
      {
        id: 'TUUPDATE_2049X22334C3',
        tripUpdate: {
          trip: { tripId: '2049X22334C3', scheduleRelationship: 'SCHEDULED' },
          stopTimeUpdate: [
            { stopId: '15211', arrival: { delay: 60, time: '9500' } },
            { stopId: '15300', arrival: { delay: 360, time: '10180' } }
          ],
          vehicle: { wheelchairAccessible: 'WHEELCHAIR_ACCESSIBLE' }
        }
      },
      {
        id: 'TUCANCEL_2049X22399C1',
        tripUpdate: {
          trip: { tripId: '2049X22399C1', scheduleRelationship: 'CANCELED' },
          stopTimeUpdate: []
        }
      }
    ]
  };
  const { trips } = parseTripUpdates(feed, false, nowSec);
  const t1 = trips.get('2049X22334C3');
  assert.equal(t1.delay, 360);
  assert.equal(t1.nextStopId, '15300');
  assert.equal(t1.wheelchair, true);
  assert.equal(t1.cancelled, false);

  const t2 = trips.get('2049X22399C1');
  assert.equal(t2.cancelled, true);
});

test('parseTripUpdates indexa trenes de Larga Distancia sin ceros iniciales', () => {
  const feed = {
    entity: [
      {
        id: 'TUUPDATE_01460',
        tripUpdate: {
          trip: { tripId: '0146012026-12-16', scheduleRelationship: 'SCHEDULED' },
          delay: 480,
          stopTimeUpdate: [{ stopId: '64100', arrival: { delay: 480, time: '12000' } }]
        }
      }
    ]
  };
  const { nums } = parseTripUpdates(feed, true, 10000);
  assert.equal(nums.get('1460')?.delay, 480);
});

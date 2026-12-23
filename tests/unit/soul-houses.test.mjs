import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const require = createRequire(import.meta.url);
const houses = require(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../TBC-APP/soul-houses.js'));

test('addressKey is deterministic from a normalized address', () => {
  assert.equal(houses.normalizeAddress('  LOADTEST 100 Main St. '), 'loadtest 100 main st');
  assert.equal(
    houses.addressKey('LOADTEST 100 Main St', 37.68, -97.33),
    houses.addressKey('loadtest  100 main st.', 37.1, -97.1)
  );
});

test('point in polygon and 25m lead match', () => {
  const square = [
    { lat: 37.6905, lng: -97.3345 },
    { lat: 37.6905, lng: -97.3265 },
    { lat: 37.6840, lng: -97.3265 },
    { lat: 37.6840, lng: -97.3345 }
  ];
  assert.equal(houses.pointInPolygon(37.6872, -97.3301, square), true);
  assert.equal(houses.pointInPolygon(37.70, -97.3301, square), false);
  const ids = houses.matchingLeadIds(
    { address: 'LOADTEST 100 Main St', addressKey: houses.addressKey('LOADTEST 100 Main St'), lat: 37.6872, lng: -97.3301 },
    [{ id: 'LOADTEST-lead-1', address: 'LOADTEST 100 Main St', lat: 37.68721, lng: -97.33011 }]
  );
  assert.deepEqual(ids, ['LOADTEST-lead-1']);
});

test('territoryIds clamp at 4', () => {
  const clamped = houses.clampTerritoryIds(['a', 'b', 'c', 'd', 'e'], 4);
  assert.deepEqual(clamped.ids, ['a', 'b', 'c', 'd']);
  assert.equal(clamped.truncated, true);
  assert.equal(houses.clampTerritoryIds(['a'], 4).truncated, false);
});

test('shrinking an area keeps a house tag that now falls outside the polygon', () => {
  const shrunk = [
    { id: 'LOADTEST-area-1', points: [
      { lat: 37.6860, lng: -97.3310 },
      { lat: 37.6860, lng: -97.3300 },
      { lat: 37.6850, lng: -97.3300 },
      { lat: 37.6850, lng: -97.3310 }
    ], assignedUids: ['qa-admin'] }
  ];
  const next = houses.unionRecordAccess({
    lat: 37.6880,
    lng: -97.3310,
    territoryIds: ['LOADTEST-area-1'],
    assignedUids: ['qa-admin', 'LOADTEST-keep']
  }, shrunk, 4);
  assert.deepEqual(next.territoryIds, ['LOADTEST-area-1']);
  assert.deepEqual(next.assignedUids, ['qa-admin', 'LOADTEST-keep']);
});

test('union recalc adds a containing area and respects the 4-territory cap', () => {
  const areas = [
    { id: 'LOADTEST-area-1', points: [
      { lat: 37.6905, lng: -97.3345 },
      { lat: 37.6905, lng: -97.3265 },
      { lat: 37.6840, lng: -97.3265 },
      { lat: 37.6840, lng: -97.3345 }
    ], assignedUids: ['qa-admin'] },
    { id: 'LOADTEST-area-5', points: [
      { lat: 37.6905, lng: -97.3345 },
      { lat: 37.6905, lng: -97.3265 },
      { lat: 37.6840, lng: -97.3265 },
      { lat: 37.6840, lng: -97.3345 }
    ], assignedUids: ['LOADTEST-member'] }
  ];
  const added = houses.unionRecordAccess({
    lat: 37.6880,
    lng: -97.3310,
    territoryIds: ['LOADTEST-keep'],
    assignedUids: ['LOADTEST-keep']
  }, areas, 4);
  assert.deepEqual(added.territoryIds, ['LOADTEST-keep', 'LOADTEST-area-1', 'LOADTEST-area-5']);
  assert.deepEqual(added.assignedUids, ['LOADTEST-keep', 'qa-admin', 'LOADTEST-member']);

  const capped = houses.unionRecordAccess({
    lat: 37.6880,
    lng: -97.3310,
    territoryIds: ['a', 'b', 'c', 'd'],
    assignedUids: ['LOADTEST-keep']
  }, areas, 4);
  assert.deepEqual(capped.territoryIds, ['a', 'b', 'c', 'd']);
  assert.equal(capped.territoryIds.length, 4);
});

test('add-only assignedUids keep existing uids and add territory members', () => {
  assert.deepEqual(
    houses.addOnlyAssignedUids(['LOADTEST-keep'], ['qa-admin', 'LOADTEST-keep']),
    ['LOADTEST-keep', 'qa-admin']
  );
});

test('assignedUids union, idempotent compare, and 450-write chunks', () => {
  const uids = houses.assignedUidsForTerritories(
    ['LOADTEST-area-1', 'LOADTEST-area-2'],
    [
      { id: 'LOADTEST-area-1', assignedUids: ['a', 'b'] },
      { id: 'LOADTEST-area-2', assignedUids: ['b', 'c'] }
    ]
  );
  assert.deepEqual(uids, ['a', 'b', 'c']);
  assert.equal(houses.sameUidList(['c', 'a'], ['a', 'c']), true);
  assert.equal(houses.sameUidList(['a'], ['a', 'b']), false);
  const chunks = houses.chunkItems(Array.from({ length: 451 }, (_, i) => i), 450);
  assert.equal(chunks.length, 2);
  assert.equal(chunks[0].length, 450);
  assert.equal(chunks[1].length, 1);
});

test('summary bullets use last outcome, visitors, and latest note', () => {
  const summary = houses.summaryFromVisits([
    { outcome: 'no_contact', notes: '', visitorNames: ['LOADTEST A'], createdAt: new Date('2026-12-22T15:00:00Z') },
    { outcome: 'talked_good', notes: 'LOADTEST asked for a Bible', visitorNames: ['LOADTEST B'], createdAt: new Date('2026-12-23T16:00:00Z') }
  ]);
  assert.equal(summary.lastOutcome, 'talked_good');
  assert.equal(summary.visitCount, 2);
  assert.match(summary.summaryBullets[0], /Talked/);
  assert.match(summary.summaryBullets[0], /LOADTEST B/);
  assert.equal(summary.summaryBullets[1], 'LOADTEST asked for a Bible');
  assert.equal(summary.summaryBullets.length, 2);
});

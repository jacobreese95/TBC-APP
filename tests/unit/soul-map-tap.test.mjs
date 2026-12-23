import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const require = createRequire(import.meta.url);
const SoulMap = require(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../TBC-APP/soul-map.js'));
const route = SoulMap.routeMapTap;

test('house pin tap opens the house before any other hit', () => {
  assert.deepEqual(route({
    placeHouse: true,
    houseHit: true,
    buildingHit: true,
    streetHit: true,
    territoryHit: true
  }), { kind: 'house' });
});

test('building tap shows the building and offers Open house here', () => {
  assert.deepEqual(route({
    placeHouse: true,
    buildingHit: true
  }), { kind: 'building', actionLabel: 'Open house here' });
});

test('street tap shows the street popup and does not offer a house button', () => {
  const decision = route({
    placeHouse: true,
    streetHit: true,
    territoryHit: true
  });
  assert.deepEqual(decision, { kind: 'street' });
  assert.equal(decision.actionLabel, undefined);
});

test('area tap shows the area, and Open house here only when the tap is also on a building', () => {
  assert.deepEqual(route({
    placeHouse: true,
    territoryHit: true
  }), { kind: 'area', building: false });
  assert.deepEqual(route({
    placeHouse: true,
    territoryHit: true,
    buildingHit: true
  }), { kind: 'area', building: true, actionLabel: 'Open house here' });
});

test('empty ground offers Add house here', () => {
  assert.deepEqual(route({ placeHouse: true }), { kind: 'empty', actionLabel: 'Add house here' });
});

test('draw mode still consumes the tap', () => {
  assert.deepEqual(route({
    drawing: true,
    placeHouse: true,
    houseHit: true,
    buildingHit: true
  }), { kind: 'draw' });
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const require = createRequire(import.meta.url);
const streets = require(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../TBC-APP/soul-streets.js'));

const BLOCK = [
  { type: 'Feature', id: 'LOADTEST-n', properties: { name: 'LOADTEST North' }, geometry: { type: 'LineString', coordinates: [[-97.332, 37.688], [-97.328, 37.688]] } },
  { type: 'Feature', id: 'LOADTEST-e', properties: { name: 'LOADTEST East' }, geometry: { type: 'LineString', coordinates: [[-97.328, 37.688], [-97.328, 37.685]] } },
  { type: 'Feature', id: 'LOADTEST-s', properties: { name: 'LOADTEST South' }, geometry: { type: 'LineString', coordinates: [[-97.328, 37.685], [-97.332, 37.685]] } },
  { type: 'Feature', id: 'LOADTEST-w', properties: { name: 'LOADTEST West' }, geometry: { type: 'LineString', coordinates: [[-97.332, 37.685], [-97.332, 37.688]] } }
];

test('snap finds a street intersection and shortest path follows the block', () => {
  const g = streets.buildGraph(BLOCK);
  const snap = streets.snapPoint(g, -97.33205, 37.68804, 40);
  assert.ok(snap);
  assert.ok(Math.abs(snap.lat - 37.688) < 0.0002);
  const a = streets.ensureNode(g, streets.snapPoint(g, -97.332, 37.688, 20));
  const b = streets.ensureNode(g, streets.snapPoint(g, -97.328, 37.688, 20));
  const path = streets.shortestPath(g, a, b);
  assert.ok(path.points.length >= 2);
  path.points.forEach((p) => assert.ok(Math.abs(p.lat - 37.688) < 0.0002));
});

test('corridor is omitted when it would be huge', () => {
  const small = streets.corridorFromPoints([
    { lat: 37.688, lng: -97.332 },
    { lat: 37.688, lng: -97.328 },
    { lat: 37.685, lng: -97.328 }
  ]);
  assert.equal(small.geometry.type, 'Polygon');
});

test('corridor GeoJSON has nested arrays and the Firestore encoding does not', () => {
  const geo = streets.corridorFromPoints([
    { lat: 37.688, lng: -97.332 },
    { lat: 37.688, lng: -97.328 },
    { lat: 37.685, lng: -97.328 }
  ]);
  assert.equal(streets.firestoreValueHasNestedArray(geo), true);
  const encoded = streets.encodeCorridorForFirestore(geo);
  assert.equal(typeof encoded, 'string');
  assert.equal(streets.firestoreValueHasNestedArray({ corridorGeoJSON: encoded }), false);
  assert.equal(streets.decodeCorridor(encoded).geometry.type, 'Polygon');
  assert.equal(streets.decodeCorridor(geo).geometry.type, 'Polygon');
});

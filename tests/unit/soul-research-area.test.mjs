import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const require = createRequire(import.meta.url);
const houses = require(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../TBC-APP/soul-houses.js'));

const square = [
  { lat: 37.6905, lng: -97.3345 },
  { lat: 37.6905, lng: -97.3265 },
  { lat: 37.6840, lng: -97.3265 },
  { lat: 37.6840, lng: -97.3345 }
];

test('empty or missing territoryIds blocks research until the house is in an area', () => {
  assert.equal(houses.houseHasTerritory({}), false);
  assert.equal(houses.houseHasTerritory({ territoryIds: [] }), false);
  assert.equal(houses.houseHasTerritory({ territoryIds: null }), false);
  assert.equal(houses.houseHasTerritory({ territoryIds: ['LOADTEST-area-1'] }), true);
  assert.equal(
    houses.RESEARCH_NEEDS_AREA_MESSAGE,
    'Add this house to an area first: draw or edit an area around it, then try again.'
  );
});

test('permission-denied research writes map to a friendly message', () => {
  const denied = houses.researchRequestErrorMessage({
    code: 'permission-denied',
    message: 'Missing or insufficient permissions.'
  });
  assert.equal(denied, houses.RESEARCH_PERMISSION_MESSAGE);
  assert.doesNotMatch(denied, /Missing or insufficient permissions/);
  assert.equal(
    houses.researchRequestErrorMessage({ message: 'Missing or insufficient permissions.' }),
    houses.RESEARCH_PERMISSION_MESSAGE
  );
  assert.equal(
    houses.researchRequestErrorMessage({ message: 'network down' }),
    'Could not request research. Please try again.'
  );
});

test('point-in-polygon retag selects houses to add, skips the 4-cap, and never removes', () => {
  const insideEmpty = { id: 'LOADTEST-house-empty', lat: 37.6872, lng: -97.3301, territoryIds: [] };
  const insideOther = { id: 'LOADTEST-house-other', lat: 37.6880, lng: -97.3310, territoryIds: ['LOADTEST-area-keep'] };
  const insideAlready = { id: 'LOADTEST-house-already', lat: 37.6865, lng: -97.3295, territoryIds: ['LOADTEST-area-1'] };
  const insideCapped = {
    id: 'LOADTEST-house-cap',
    lat: 37.6870,
    lng: -97.3300,
    territoryIds: ['a', 'b', 'c', 'd']
  };
  const outside = { id: 'LOADTEST-house-out', lat: 37.7000, lng: -97.3301, territoryIds: [] };
  const missingPoint = { id: 'LOADTEST-house-nopoint', territoryIds: [] };

  const selection = houses.housesToAddToTerritory(
    [insideEmpty, insideOther, insideAlready, insideCapped, outside, missingPoint],
    'LOADTEST-area-1',
    square,
    4
  );

  assert.deepEqual(selection.add, ['LOADTEST-house-empty', 'LOADTEST-house-other']);
  assert.deepEqual(selection.skippedCap, ['LOADTEST-house-cap']);
  assert.equal(selection.add.indexOf('LOADTEST-house-already'), -1);
  assert.equal(selection.add.indexOf('LOADTEST-house-out'), -1);
  assert.equal(selection.add.indexOf('LOADTEST-house-cap'), -1);

  const kept = houses.houseTerritoryIds(insideOther).concat(['LOADTEST-area-1']);
  assert.deepEqual(kept, ['LOADTEST-area-keep', 'LOADTEST-area-1']);
  assert.deepEqual(houses.houseTerritoryIds(insideCapped), ['a', 'b', 'c', 'd']);
});

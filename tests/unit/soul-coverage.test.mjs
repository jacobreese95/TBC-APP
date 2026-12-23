import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const require = createRequire(import.meta.url);
const coverage = require(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../TBC-APP/soul-coverage.js'));

test('coverage weights recent visits and caps points', () => {
  const now = Date.parse('2026-12-23T00:00:00Z');
  const houses = [
    { id: 'LOADTEST-recent', lat: 37.68, lng: -97.33 },
    { id: 'LOADTEST-old', lat: 37.69, lng: -97.32 },
    { id: 'LOADTEST-never', lat: 37.67, lng: -97.31 }
  ];
  const visits = {
    'LOADTEST-recent': [{ createdAt: '2026-12-20T00:00:00Z' }],
    'LOADTEST-old': [{ createdAt: '2026-01-01T00:00:00Z' }]
  };
  const recent = coverage.buildCoveragePoints(houses, visits, { now, windowDays: 30 });
  assert.equal(recent.find((p) => p.id === 'LOADTEST-recent').covered, true);
  assert.equal(recent.find((p) => p.id === 'LOADTEST-old').covered, false);
  assert.equal(recent.find((p) => p.id === 'LOADTEST-never').covered, false);
  const many = Array.from({ length: 450 }, (_, i) => ({ id: 'LOADTEST-' + i, lat: 37.6, lng: -97.3 }));
  assert.equal(coverage.buildCoveragePoints(many, {}, { now, maxPoints: 400 }).length, 400);
});

test('mapPool keeps concurrency between 2 and the cap', async () => {
  const stats = {};
  let inFlight = 0;
  let seenMax = 0;
  const items = Array.from({ length: 24 }, (_, i) => i);
  const result = await coverage.mapPool(items, 10, async () => {
    inFlight += 1;
    seenMax = Math.max(seenMax, inFlight);
    await new Promise((resolve) => setTimeout(resolve, 20));
    inFlight -= 1;
  }, stats);
  assert.equal(result.count, 24);
  assert.ok(seenMax > 1);
  assert.ok(seenMax <= 10);
  assert.equal(stats.maxInFlight, seenMax);
});

test('mapPool caps concurrency at 12 even if asked for more', async () => {
  let inFlight = 0;
  let seenMax = 0;
  await coverage.mapPool(Array.from({ length: 30 }, (_, i) => i), 40, async () => {
    inFlight += 1;
    seenMax = Math.max(seenMax, inFlight);
    await new Promise((resolve) => setTimeout(resolve, 15));
    inFlight -= 1;
  });
  assert.ok(seenMax <= 12);
});

test('coverage cache reuses computed features until the key changes', () => {
  const cache = coverage.createCoverageCache();
  let computes = 0;
  const houses = [{ id: 'LOADTEST-a' }];
  const visits = { 'LOADTEST-a': [{ createdAt: '2026-12-20T00:00:00Z' }] };
  const key = coverage.coverageCacheKey(houses, visits, 90);
  const first = cache.read(key, () => {
    computes += 1;
    return [{ id: 'LOADTEST-a' }];
  });
  const second = cache.read(key, () => {
    computes += 1;
    return [{ id: 'LOADTEST-b' }];
  });
  assert.equal(computes, 1);
  assert.equal(second, first);
  const nextKey = coverage.coverageCacheKey(houses, visits, 30);
  cache.read(nextKey, () => {
    computes += 1;
    return [{ id: 'LOADTEST-c' }];
  });
  assert.equal(computes, 2);
  cache.clear();
  assert.equal(cache.peek(), null);
});

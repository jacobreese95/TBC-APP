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

// Shared Firestore emulator target for the rules test suites.
//
// Resolution order:
//   1. FIRESTORE_EMULATOR_HOST ("host:port"), set automatically by
//      `firebase emulators:exec`, so the tests follow whatever emulator it
//      started (including one on an alternate port or from --config).
//   2. RULES_EMULATOR_PORT (port only; host from firebase.json).
//   3. FIRESTORE_EMULATOR_PORT (legacy; scripts/test-rules.mjs sets it).
// If none of these is set, this throws: the suites must not silently fall back to
// the firebase.json port (8185), which on a shared machine may be someone else's emulator.
const fs = require('fs');
const path = require('path');

function firebaseDefaults() {
  try {
    const cfg = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../firebase.json'), 'utf8'));
    const e = (cfg.emulators && cfg.emulators.firestore) || {};
    return { host: e.host || '127.0.0.1', port: Number(e.port) || 8080 };
  } catch {
    return { host: '127.0.0.1', port: 8185 };
  }
}

function parseHostPort(value) {
  const v = String(value).trim().replace(/^[a-z]+:\/\//i, '');
  const m = v.match(/^\[([^\]]+)\]:(\d+)$/) || v.match(/^(.+):(\d+)$/);
  return m ? { host: m[1], port: Number(m[2]) } : null;
}

function parsePortEnv(name, value) {
  const s = String(value).trim();
  const n = Number(s);
  if (!/^\d+$/.test(s) || !Number.isInteger(n) || n < 1 || n > 65535) {
    throw new Error(`${name} must be an integer port from 1 to 65535, got: "${value}".`);
  }
  return n;
}

function firestoreEmulatorTarget() {
  if (process.env.FIRESTORE_EMULATOR_HOST) {
    const fromExec = parseHostPort(process.env.FIRESTORE_EMULATOR_HOST);
    if (!fromExec) {
      throw new Error(`FIRESTORE_EMULATOR_HOST must be "host:port", got: "${process.env.FIRESTORE_EMULATOR_HOST}".`);
    }
    return fromExec;
  }
  const d = firebaseDefaults();
  for (const name of ['RULES_EMULATOR_PORT', 'FIRESTORE_EMULATOR_PORT']) {
    const v = process.env[name];
    if (v !== undefined && v !== '') return { host: d.host, port: parsePortEnv(name, v) };
  }
  throw new Error(
    'No Firestore emulator target: none of FIRESTORE_EMULATOR_HOST, RULES_EMULATOR_PORT or ' +
    'FIRESTORE_EMULATOR_PORT is set. Run the rules suites through `npm run test:rules` (which starts ' +
    'the emulator via `firebase emulators:exec` and sets FIRESTORE_EMULATOR_HOST), or run them inside ' +
    '`firebase emulators:exec`, or set RULES_EMULATOR_PORT to the port of an emulator you started ' +
    `yourself. Refusing to guess the firebase.json port (${d.port}), which on a shared machine may be another emulator.`,
  );
}

module.exports = { firestoreEmulatorTarget, firebaseDefaults };

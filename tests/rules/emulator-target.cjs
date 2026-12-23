// Shared Firestore emulator target for the rules test suites.
//
// Resolution order:
//   1. FIRESTORE_EMULATOR_HOST ("host:port"), set automatically by
//      `firebase emulators:exec`, so the tests follow whatever emulator it
//      started (including one on an alternate port or from --config).
//   2. RULES_EMULATOR_PORT (port only; host from firebase.json).
//   3. FIRESTORE_EMULATOR_PORT (legacy; scripts/test-rules.mjs sets it).
//   4. emulators.firestore in the repo's firebase.json (host 127.0.0.1, port 8185).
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

function firestoreEmulatorTarget() {
  const fromExec = process.env.FIRESTORE_EMULATOR_HOST && parseHostPort(process.env.FIRESTORE_EMULATOR_HOST);
  if (fromExec) return fromExec;
  const d = firebaseDefaults();
  const p = process.env.RULES_EMULATOR_PORT || process.env.FIRESTORE_EMULATOR_PORT;
  if (p && Number(p)) return { host: d.host, port: Number(p) };
  return d;
}

module.exports = { firestoreEmulatorTarget, firebaseDefaults };

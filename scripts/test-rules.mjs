#!/usr/bin/env node
// Firestore security-rules tests (Firebase emulator + @firebase/rules-unit-testing).
//
// The rules file is NOT in this repo yet; it will arrive from the Security Bot's
// branch `security/firestore-rules`. Looked up in this order:
//   1. $FIRESTORE_RULES (path)
//   2. firestore.rules (repo root)
//   3. TBC-APP/firestore.rules
// If none exists, the step prints SKIP and exits 0.
//
// If the rules file is not at ./firestore.rules, a temporary firebase config is
// written under the OS temp dir that points at it, so nothing in the repo changes.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const root = process.cwd();
const candidates = [process.env.FIRESTORE_RULES, "firestore.rules", path.join("TBC-APP", "firestore.rules")].filter(Boolean);
const found = candidates.map((p) => path.resolve(root, p)).find((p) => fs.existsSync(p));

if (!found) {
  console.log(`SKIP  Firestore rules tests: no rules file found (looked for ${candidates.join(", ")}).`);
  console.log("      Expected once the Security Bot's branch security/firestore-rules adds firestore.rules.");
  process.exit(0);
}
console.log(`Using Firestore rules: ${path.relative(root, found) || found}`);

const base = JSON.parse(fs.readFileSync(path.join(root, "firebase.json"), "utf8"));

// Emulator port: RULES_EMULATOR_PORT overrides emulators.firestore.port in firebase.json.
// Both rules suites read the port of the emulator that `emulators:exec` starts
// (FIRESTORE_EMULATOR_HOST), so they follow this port, or the port in a --config file.
const override = process.env.RULES_EMULATOR_PORT;
if (override && !/^\d+$/.test(override)) {
  console.error(`RULES_EMULATOR_PORT must be a port number, got: ${override}`);
  process.exit(1);
}
const port = Number(override) || base.emulators?.firestore?.port || 8080;
const portChanged = port !== (base.emulators?.firestore?.port || 8080);

let configPath = path.join(root, "firebase.json");
let tmpDir = null;
if (path.resolve(root, base.firestore.rules) !== found || portChanged) {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "tbc-rules-"));
  configPath = path.join(tmpDir, "firebase.json");
  const emulators = { ...(base.emulators || {}), firestore: { ...((base.emulators || {}).firestore || {}), port } };
  // Rules paths inside the config are relative to the config file, so make them absolute.
  const abs = (rel) => path.resolve(root, rel);
  const cfg = { ...base, emulators, firestore: { rules: found } };
  if (base.storage?.rules) cfg.storage = { ...base.storage, rules: abs(base.storage.rules) };
  fs.writeFileSync(configPath, JSON.stringify(cfg, null, 2));
}
if (portChanged) console.log(`Using Firestore emulator port ${port} (RULES_EMULATOR_PORT)`);
const firebaseBin = path.join(root, "node_modules", ".bin", "firebase");
const inner = "node --test --test-reporter=spec tests/rules/firestore.rules.suite.mjs";
// Also run the visual editor content rules tests (tests/rules/content.test.cjs) against the same emulator.
// Also run the DM unsend rules checks (tests/rules/dm-unsend.test.cjs) against the same emulator.
const innerAll = inner + " && node tests/rules/content.test.cjs && node tests/rules/dm-unsend.test.cjs";
// Extra firebase args (e.g. `-- --config other.json`) are passed through to emulators:exec.
const extraArgs = process.argv.slice(2);
const r = spawnSync(firebaseBin, [
  "emulators:exec", "--only", "firestore", "--project", "demo-tbc-qa", "--config", configPath, ...extraArgs, innerAll,
], {
  cwd: root,
  stdio: "inherit",
  env: { ...process.env, FIRESTORE_RULES_PATH: found, FIRESTORE_EMULATOR_PORT: String(port) },
});
if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
if (r.error) { console.error(r.error); process.exit(1); }
process.exit(r.status ?? 1);

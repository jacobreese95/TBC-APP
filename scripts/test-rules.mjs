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
let configPath = path.join(root, "firebase.json");
let tmpDir = null;
if (path.resolve(root, base.firestore.rules) !== found) {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "tbc-rules-"));
  configPath = path.join(tmpDir, "firebase.json");
  fs.writeFileSync(configPath, JSON.stringify({ ...base, firestore: { rules: found } }, null, 2));
}

const port = base.emulators?.firestore?.port || 8080;
const firebaseBin = path.join(root, "node_modules", ".bin", "firebase");
const inner = "node --test --test-reporter=spec tests/rules/firestore.rules.suite.mjs";
// Also run the visual editor content rules tests (tests/rules/content.test.cjs) against the same emulator.
const innerAll = inner + " && node tests/rules/content.test.cjs";
const r = spawnSync(firebaseBin, [
  "emulators:exec", "--only", "firestore", "--project", "demo-tbc-qa", "--config", configPath, innerAll,
], {
  cwd: root,
  stdio: "inherit",
  env: { ...process.env, FIRESTORE_RULES_PATH: found, FIRESTORE_EMULATOR_PORT: String(port) },
});
if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
if (r.error) { console.error(r.error); process.exit(1); }
process.exit(r.status ?? 1);

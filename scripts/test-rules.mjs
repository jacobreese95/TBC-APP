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

function fail(msg) {
  console.error(`ERROR  ${msg}`);
  process.exit(1);
}

// Extra firebase args (e.g. `-- --config other.json`) are passed through to emulators:exec.
const extraArgs = process.argv.slice(2);

// A --config / -c the caller passed through (last one wins in firebase-tools).
function userConfigArg(args) {
  let cfg;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--config" || a === "-c") cfg = args[++i];
    else if (a.startsWith("--config=")) cfg = a.slice("--config=".length);
    else if (/^-c.+/.test(a)) cfg = a.slice(2).replace(/^=/, "");
  }
  return cfg;
}
const userConfig = userConfigArg(extraArgs);
if (userConfig !== undefined && !userConfig) fail("--config was given without a file path.");

// Emulator port: RULES_EMULATOR_PORT overrides emulators.firestore.port in firebase.json.
// Both rules suites read the port of the emulator that `emulators:exec` starts
// (FIRESTORE_EMULATOR_HOST), so they follow this port, or the port in a --config file.
// RULES_EMULATOR_PORT and a passed-through --config cannot be combined (see below).
const override = process.env.RULES_EMULATOR_PORT;
const hasOverride = override !== undefined && override !== "";
if (hasOverride) {
  const n = Number(override);
  if (!/^\d+$/.test(override.trim()) || !Number.isInteger(n) || n < 1 || n > 65535) {
    fail(`RULES_EMULATOR_PORT must be an integer port from 1 to 65535, got: "${override}".`);
  }
}
if (hasOverride && userConfig !== undefined) {
  fail(
    `RULES_EMULATOR_PORT=${override} and --config ${userConfig} were both given. ` +
    "Use one or the other: RULES_EMULATOR_PORT sets the Firestore emulator port, while a --config file " +
    "replaces the config this script builds (and so would silently ignore RULES_EMULATOR_PORT). " +
    "To use a custom config, unset RULES_EMULATOR_PORT and put the port in that file's emulators.firestore.port.",
  );
}

const base = JSON.parse(fs.readFileSync(path.join(root, "firebase.json"), "utf8"));
const defaultPort = base.emulators?.firestore?.port || 8080;
const port = hasOverride ? Number(override) : defaultPort;
const portChanged = port !== defaultPort;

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

// Port the emulator will actually listen on, read from the config firebase-tools will load.
let effectiveConfig = configPath;
let effectivePort = port;
let portSource = hasOverride ? "RULES_EMULATOR_PORT" : "firebase.json";
if (userConfig !== undefined) {
  effectiveConfig = path.resolve(root, userConfig);
  let uc;
  try {
    uc = JSON.parse(fs.readFileSync(effectiveConfig, "utf8"));
  } catch (e) {
    fail(`--config ${userConfig}: cannot read it as JSON (${e.message}).`);
  }
  effectivePort = uc.emulators?.firestore?.port || 8080;
  portSource = `--config ${userConfig}`;
}
console.log(`Using Firestore emulator port ${effectivePort} (${portSource}, config ${effectiveConfig.startsWith(root + path.sep) ? path.relative(root, effectiveConfig) : effectiveConfig})`);

const firebaseBin = path.join(root, "node_modules", ".bin", "firebase");
const inner = "node --test --test-reporter=spec tests/rules/firestore.rules.suite.mjs";
// Also run the visual editor content rules tests (tests/rules/content.test.cjs) against the same emulator.
// Also run the DM unsend rules checks (tests/rules/dm-unsend.test.cjs) against the same emulator.
// Also run the DM new-thread rules checks (tests/rules/dm-new-thread.test.cjs) against the same emulator.
// Also run the leaders/admins-only DM rules checks (tests/rules/dm-leaders-only.test.cjs).
// Also run soul winning house, people, and outing rules checks.
const innerAll = inner + " && node tests/rules/content.test.cjs && node tests/rules/dm-unsend.test.cjs && node tests/rules/dm-new-thread.test.cjs && node tests/rules/dm-leaders-only.test.cjs && node tests/rules/soul-houses.test.cjs && node tests/rules/soul-people.test.cjs && node tests/rules/soul-outings.test.cjs && node tests/rules/soul-research.test.cjs && node tests/rules/soul-teams.test.cjs";
const r = spawnSync(firebaseBin, [
  "emulators:exec", "--only", "firestore", "--project", "demo-tbc-qa", "--config", configPath, ...extraArgs, innerAll,
], {
  cwd: root,
  stdio: "inherit",
  env: { ...process.env, FIRESTORE_RULES_PATH: found, FIRESTORE_EMULATOR_PORT: String(effectivePort) },
});
if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
if (r.error) { console.error(r.error); process.exit(1); }
process.exit(r.status ?? 1);

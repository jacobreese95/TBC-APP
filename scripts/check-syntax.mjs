#!/usr/bin/env node
// JS syntax check: runs "node --check" on every .js/.mjs/.cjs file in the repo
// (tracked or not), skipping node_modules, .git, Playwright output folders.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const SKIP_DIRS = new Set(["node_modules", ".git", "test-results", "playwright-report", ".wrangler", ".firebase"]);
const EXT = new Set([".js", ".mjs", ".cjs"]);

function walk(dir, out = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      if (!SKIP_DIRS.has(ent.name)) walk(p, out);
    } else if (ent.isFile() && EXT.has(path.extname(ent.name))) {
      out.push(p);
    }
  }
  return out;
}

const files = walk(root).sort();
let failed = 0;
for (const f of files) {
  const rel = path.relative(root, f);
  let r = spawnSync(process.execPath, ["--check", f], { encoding: "utf8" });
  let mode = "script";
  if (r.status !== 0 && path.extname(f) === ".js") {
    // A root package.json without "type": "module" makes Node parse .js files as
    // CommonJS. Retry as an ES module so valid ESM files (e.g. Cloudflare
    // Workers using `export default`) are not reported as syntax errors.
    const src = fs.readFileSync(f);
    const m = spawnSync(process.execPath, ["--input-type=module", "--check"], { input: src, encoding: "utf8" });
    if (m.status === 0) { r = m; mode = "module"; }
  }
  if (r.status === 0) {
    console.log(`ok    ${rel}${mode === "module" ? "  (ES module)" : ""}`);
  } else {
    failed++;
    const msg = (r.stderr || r.stdout || "").trim().split("\n").slice(0, 6).join("\n      ");
    console.log(`FAIL  ${rel}\n      ${msg}`);
  }
}
console.log(`\nJS syntax: ${files.length - failed}/${files.length} passed${failed ? `, ${failed} failed` : ""}`);
process.exit(failed ? 1 : 0);

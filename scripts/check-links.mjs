#!/usr/bin/env node
// Local link and asset checker.
//   - HTML: href, src, poster, srcset, data-src, action, plus
//     <meta http-equiv="refresh"> targets.
//   - Inline <script> and local .js files: static string literals that look like
//     local file paths (e.g. "images/foo.png", 'login.html').
//   - CSS: url(...) and @import "...".
//   - JSON: string values that look like local file paths (e.g. content.json).
// Local targets must exist (case-sensitive). External http(s) links are skipped
// unless --external is passed, which then checks them over the network.
//
// Config: qa.config.json { "siteRoot": ".", "linkIgnore": [ "regex", ... ] }
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const args = process.argv.slice(2);
const checkExternal = args.includes("--external");
const cfgPath = path.join(root, "qa.config.json");
const cfg = fs.existsSync(cfgPath) ? JSON.parse(fs.readFileSync(cfgPath, "utf8")) : {};
const siteRoot = path.resolve(root, cfg.siteRoot || ".");
const ignore = (cfg.linkIgnore || []).map((s) => new RegExp(s));

const SKIP_DIRS = new Set(["node_modules", ".git", "test-results", "playwright-report", ".wrangler", ".firebase", ".github"]);
const ASSET_EXT = /\.(html?|css|js|mjs|json|png|jpe?g|gif|svg|webp|ico|avif|mp4|webm|mov|mp3|wav|ogg|pdf|ics|txt|xml|webmanifest|woff2?|ttf|otf)$/i;

function walk(dir, out = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      if (!SKIP_DIRS.has(ent.name)) walk(p, out);
    } else if (ent.isFile()) out.push(p);
  }
  return out;
}

const lineOf = (text, idx) => text.slice(0, idx).split("\n").length;

// Case-sensitive existence check (Linux CI is case-sensitive).
function existsCaseSensitive(p) {
  const rel = path.relative(root, p);
  if (rel.startsWith("..")) return fs.existsSync(p);
  let cur = root;
  for (const part of rel.split(path.sep).filter(Boolean)) {
    let names;
    try { names = fs.readdirSync(cur); } catch { return false; }
    if (!names.includes(part)) return false;
    cur = path.join(cur, part);
  }
  return true;
}

function resolves(target) {
  if (existsCaseSensitive(target)) {
    if (fs.statSync(target).isDirectory()) {
      return existsCaseSensitive(path.join(target, "index.html")) || existsCaseSensitive(path.join(target, "index.htm"));
    }
    return true;
  }
  // Extensionless clean URLs, e.g. /about -> about.html
  if (!path.extname(target) && existsCaseSensitive(target + ".html")) return true;
  return false;
}

const refs = []; // {file, line, url, kind}
function add(file, text, idx, url, kind) {
  url = String(url).trim();
  if (!url) return;
  refs.push({ file, line: lineOf(text, idx), url, kind });
}

const ATTR = /\b(href|src|poster|srcset|data-src|action)\s*=\s*("([^"]*)"|'([^']*)'|([^\s"'>]+))/gi;
// Blank out HTML comments and the contents of <script>/<style> so that JS/CSS
// code such as "img.src = url;" is never mistaken for an HTML attribute.
function stripNonMarkup(text) {
  const blank = (s) => s.replace(/[^\n]/g, " ");
  return text
    .replace(/<!--[\s\S]*?-->/g, blank)
    .replace(/(<script\b[^>]*>)([\s\S]*?)(<\/script>)/gi, (m, a, b, c) => a + blank(b) + c)
    .replace(/(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi, (m, a, b, c) => a + blank(b) + c);
}
const TAG = /<[a-zA-Z][^>]*>/g;
function scanHtml(file, text) {
  const markup = stripNonMarkup(text);
  const attrMatches = [];
  for (const t of markup.matchAll(TAG)) {
    for (const m of t[0].matchAll(ATTR)) {
      m.index += t.index;
      attrMatches.push(m);
    }
  }
  for (const m of attrMatches) {
    const attr = m[1].toLowerCase();
    const val = m[3] ?? m[4] ?? m[5] ?? "";
    if (attr === "srcset") {
      for (const part of val.split(",")) {
        const u = part.trim().split(/\s+/)[0];
        if (u) add(file, text, m.index, u, "srcset");
      }
    } else add(file, text, m.index, val, attr);
  }
  for (const m of text.matchAll(/<meta[^>]+http-equiv\s*=\s*["']?refresh["']?[^>]*>/gi)) {
    const u = /url\s*=\s*['"]?([^'";\s]+)/i.exec(m[0]);
    if (u) add(file, text, m.index, u[1], "refresh");
  }
  for (const m of text.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)) scanCss(file, text, m[1], m.index);
  for (const m of text.matchAll(/\bstyle\s*=\s*"([^"]*)"/gi)) scanCss(file, text, m[1], m.index);
}

// Static string literals that look like local paths with a file extension.
const JS_STR = /(["'`])((?:\.{1,2}\/|\/)?[\w\-./ %]+\.[A-Za-z0-9]{2,11}(?:[?#][^"'`]*)?)\1/g;
function scanJsStrings(file, fullText, js, base) {
  for (const m of js.matchAll(JS_STR)) {
    const u = m[2];
    if (!ASSET_EXT.test(u.split(/[?#]/)[0])) continue;
    if (/^(https?:)?\/\//i.test(u)) continue;
    if (/\s/.test(u)) continue;
    if (/^\d+(\.\d+)+$/.test(u) || /^(text|application|image|audio|video|font)\//.test(u)) continue;
    // Bare filenames without a directory are too ambiguous in JS, except page links.
    if (!u.includes("/") && !/\.html?$/i.test(u.split(/[?#]/)[0])) continue;
    refs.push({ file, line: lineOf(fullText, base + m.index), url: u, kind: "js-string", fromJs: true });
  }
}

function scanCss(file, fullText, css, base = 0) {
  for (const m of css.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)'"]*))\s*\)/gi)) {
    const u = (m[1] ?? m[2] ?? m[3] ?? "").trim();
    if (u) refs.push({ file, line: lineOf(fullText, base + m.index), url: u, kind: "css-url" });
  }
  for (const m of css.matchAll(/@import\s+(?:"([^"]*)"|'([^']*)')/gi)) {
    refs.push({ file, line: lineOf(fullText, base + m.index), url: (m[1] ?? m[2]).trim(), kind: "css-import" });
  }
}

function scanJson(file, text) {
  let data;
  try { data = JSON.parse(text); } catch { return; }
  const URL_KEYS = new Set(["src", "href", "url", "start_url", "action", "new_note_url", "icon", "image", "photo", "featurePhoto"]);
  const visit = (v, key = "") => {
    if (typeof v === "string") {
      if (!URL_KEYS.has(key) && !/photo|image|icon|logo/i.test(key)) return;
      if (ASSET_EXT.test(v.split(/[?#]/)[0]) && !/^(https?:)?\/\//i.test(v) && !/\s/.test(v) && !/^(text|application|image)\//.test(v)) {
        const idx = text.indexOf(JSON.stringify(v));
        refs.push({ file, line: idx >= 0 ? lineOf(text, idx) : 1, url: v, kind: "json" });
      }
    } else if (Array.isArray(v)) v.forEach((x) => visit(x, key));
    else if (v && typeof v === "object") Object.entries(v).forEach(([k, x]) => visit(x, k));
  };
  visit(data);
}

const files = walk(root).sort();
for (const f of files) {
  const ext = path.extname(f).toLowerCase();
  if (![".html", ".htm", ".css", ".json", ".webmanifest"].includes(ext)) continue;
  if (["package.json", "package-lock.json", "qa.config.json"].includes(path.basename(f))) continue;
  const rel = path.relative(root, f);
  if (rel.startsWith("tests" + path.sep) || rel.startsWith("scripts" + path.sep)) continue;
  const text = fs.readFileSync(f, "utf8");
  if (ext === ".html" || ext === ".htm") scanHtml(f, text);
  else if (ext === ".css") scanCss(f, text, text);
  else if (ext === ".json") scanJson(f, text);
  else continue; // JS string literals are not href/src attributes
}

const failures = [];
const external = new Map();
let checked = 0, skipped = 0;
const seen = new Set();
for (const r of refs) {
  const key = `${r.file}:${r.line}:${r.url}`;
  if (seen.has(key)) continue;
  seen.add(key);
  const u = r.url.replace(/&amp;/g, "&");
  if (u.startsWith("#")) { skipped++; continue; }
  if (/^(mailto:|tel:|sms:|data:|blob:|javascript:|about:|intent:|geo:)/i.test(u)) { skipped++; continue; }
  if (/^(https?:)?\/\//i.test(u)) {
    const abs = u.startsWith("//") ? "https:" + u : u;
    if (!external.has(abs)) external.set(abs, []);
    external.get(abs).push(r);
    continue;
  }
  if (/\$\{|\{\{|<%/.test(u)) { skipped++; continue; } // template expressions
  if (/['"+]/.test(u) || /;$/.test(u)) { skipped++; continue; } // JS-built values
  if (ignore.some((re) => re.test(u))) { skipped++; continue; }
  let clean;
  try { clean = decodeURIComponent(u.split(/[?#]/)[0]); } catch { clean = u.split(/[?#]/)[0]; }
  if (!clean) { skipped++; continue; }
  const candidates = [];
  if (clean.startsWith("/")) {
    candidates.push(path.join(siteRoot, clean));
  } else {
    candidates.push(path.resolve(path.dirname(r.file), clean));
    // JS strings / JSON values may be written relative to the site root.
    if ((r.fromJs || r.kind === "json") && path.dirname(r.file) !== siteRoot) candidates.push(path.resolve(siteRoot, clean));
  }
  checked++;
  if (!candidates.some(resolves)) {
    failures.push({ ...r, tried: candidates.map((c) => path.relative(root, c) || ".") });
  }
}

const relf = (f) => path.relative(root, f);
for (const f of failures) {
  console.log(`FAIL  ${relf(f.file)}:${f.line}  missing local target "${f.url}" (${f.kind}; looked for ${f.tried.join(" or ")})`);
}
console.log(`\nLocal links/assets: ${checked} checked, ${checked - failures.length} resolved, ${failures.length} missing, ${skipped} skipped (fragments, mailto/tel/data, templates), ${external.size} external URLs ${checkExternal ? "" : "skipped (use --external)"}`);

let extFail = 0;
if (checkExternal) {
  const urls = [...external.keys()].sort();
  for (const u of urls) {
    let status = 0, err = "";
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 15000);
      const headers = { "user-agent": "Mozilla/5.0 (tbc-qa link check)" };
      let res = await fetch(u, { method: "HEAD", redirect: "follow", signal: ctrl.signal, headers });
      if (res.status === 405 || res.status === 403 || res.status === 400) {
        res = await fetch(u, { method: "GET", redirect: "follow", signal: ctrl.signal, headers });
      }
      clearTimeout(t);
      status = res.status;
    } catch (e) { err = e.cause?.code || e.name || String(e); }
    const ok = status >= 200 && status < 400;
    if (!ok) extFail++;
    const where = external.get(u).map((r) => `${relf(r.file)}:${r.line}`).join(", ");
    console.log(`${ok ? "ok   " : "FAIL "} external ${status || err}  ${u}  (${where})`);
  }
  console.log(`\nExternal links: ${urls.length} checked, ${extFail} failed`);
}

process.exit(failures.length || extFail ? 1 : 0);

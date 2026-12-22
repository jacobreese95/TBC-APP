// Shared helpers for the Playwright smoke tests.
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const repoRoot = path.resolve(__dirname, "..");
const qa = require("../qa.config.json");
const siteRoot = path.resolve(repoRoot, qa.siteRoot || ".");

const SKIP_DIRS = new Set([
  "node_modules",
  ".git",
  "test-results",
  "playwright-report",
  ".wrangler",
  ".firebase",
  ".github",
]);

function walkHtmlFiles(dir, baseDir = dir, out = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      if (!SKIP_DIRS.has(ent.name)) walkHtmlFiles(full, baseDir, out);
    } else if (ent.isFile() && /\.html?$/i.test(ent.name)) {
      out.push(path.relative(baseDir, full).split(path.sep).join("/"));
    }
  }
  return out;
}

// All HTML pages that belong to the site, as URL paths relative to the site root.
// Uses git ls-files when inside a git checkout, and falls back to walking siteRoot
// on the filesystem when running outside git (e.g. exported tarball or worktree without .git).
function listPages() {
  try {
    const out = execFileSync("git", ["ls-files", "*.html", "*.htm"], {
      cwd: repoRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    const prefix = path.relative(repoRoot, siteRoot).split(path.sep).join("/");
    const pages = out
      .split("\n")
      .filter(Boolean)
      .filter((f) => !prefix || f.startsWith(prefix + "/"))
      .map((f) => (prefix ? f.slice(prefix.length + 1) : f))
      .sort();
    if (pages.length > 0) return pages;
  } catch {
    // Not a git checkout or git unavailable; fall back to filesystem walk.
  }
  return walkHtmlFiles(siteRoot).sort();
}

const isLocal = (url, baseURL) => url.startsWith(baseURL) || url.startsWith(baseURL.replace("127.0.0.1", "localhost"));

// Attach listeners that record console errors, uncaught exceptions and failed
// local requests. Local net::ERR_ABORTED failures are tracked separately in
// abortedLocal so callers can treat them as benign ONLY when a top-level
// navigation/redirect occurred (e.g. auth.js redirecting signed-out visitors
// to login.html mid-load), while genuine HTTP 4xx/5xx and non-abort failures
// always land in failedLocal.
function watchPage(page, baseURL) {
  const consoleErrors = [];
  const pageErrors = [];
  const failedLocal = [];
  const abortedLocal = [];
  const failedExternal = [];
  const navigations = [];

  page.on("framenavigated", (frame) => {
    if (frame === page.mainFrame()) navigations.push(frame.url());
  });
  page.on("console", (msg) => {
    if (msg.type() !== "error") return;
    const loc = msg.location() || {};
    const text = msg.text();
    // "Failed to load resource" is reported with the resource URL as location;
    // the response/requestfailed listeners below cover those with better detail.
    if (/^Failed to load resource/.test(text)) return;
    consoleErrors.push(`${text}${loc.url ? ` (${loc.url.replace(baseURL, "")}:${loc.lineNumber ?? "?"})` : ""}`);
  });
  page.on("pageerror", (err) => pageErrors.push(err.message));
  page.on("response", (res) => {
    if (res.status() < 400) return;
    const line = `HTTP ${res.status()} ${res.url().replace(baseURL, "")}`;
    (isLocal(res.url(), baseURL) ? failedLocal : failedExternal).push(line);
  });
  page.on("requestfailed", (req) => {
    const err = req.failure()?.errorText || "failed";
    if (err === "net::ERR_ABORTED" && req.resourceType() === "media") return; // media preload cancelled by navigation
    const line = `${err} ${req.url().replace(baseURL, "")}`;
    if (!isLocal(req.url(), baseURL)) {
      failedExternal.push(line);
    } else if (err === "net::ERR_ABORTED") {
      abortedLocal.push(line);
    } else {
      failedLocal.push(line);
    }
  });
  return { consoleErrors, pageErrors, failedLocal, abortedLocal, failedExternal, navigations };
}

module.exports = { listPages, walkHtmlFiles, watchPage, siteRoot, repoRoot, qa };

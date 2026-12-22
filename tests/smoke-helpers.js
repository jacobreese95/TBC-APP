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
// local requests. A local net::ERR_ABORTED is dropped only when the main frame
// actually navigated to a different page (see navigatedAway / pageKey below),
// e.g. auth.js redirecting signed-out visitors to login.html mid-load. Aborts
// without such a navigation, and genuine HTTP 4xx/5xx and other failures,
// are still reported in failedLocal.
function watchPage(page, baseURL) {
  const consoleErrors = [];
  const pageErrors = [];
  const failedLocal = [];
  const failedExternal = [];
  // Main-frame navigations, used to tell "request cancelled because the page navigated
  // away" apart from a genuine failure (see navigatedAway below).
  const mainFrameUrls = [];
  page.on("framenavigated", (frame) => {
    if (frame === page.mainFrame()) mainFrameUrls.push(frame.url());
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
    if (isLocal(res.url(), baseURL)) failedLocal.push({ line, aborted: false });
    else failedExternal.push(line);
  });
  page.on("requestfailed", (req) => {
    const err = req.failure()?.errorText || "failed";
    if (err === "net::ERR_ABORTED" && req.resourceType() === "media") return; // media preload cancelled by navigation
    const line = `${err} ${req.url().replace(baseURL, "")}`;
    if (isLocal(req.url(), baseURL)) failedLocal.push({ line, aborted: err === "net::ERR_ABORTED" });
    else failedExternal.push(line);
  });
  // True when the main frame moved to a different page after the initial load, e.g. a
  // placeholder page doing location.replace(), or auth.js sending a signed-out visitor
  // to login.html / a pending user to pending.html. The server's own .html -> extensionless
  // redirect (Cloudflare assets html_handling) and index.html -> "/" are the same page.
  const navigatedAway = () => {
    const keys = mainFrameUrls.filter((u) => u && u !== "about:blank").map(pageKey);
    return keys.some((k) => k !== keys[0]);
  };
  const result = { consoleErrors, pageErrors, failedExternal, navigatedAway };
  // Evaluated when the test reads it (after the page settled): a local net::ERR_ABORTED is
  // dropped only if the page actually navigated to a different page. Aborts without such a
  // navigation, 404s, other network errors and console errors are still reported.
  Object.defineProperty(result, "failedLocal", {
    enumerable: true,
    get: () => failedLocal.filter((f) => !(f.aborted && navigatedAway())).map((f) => f.line),
  });
  return result;
}

function pageKey(u) {
  try {
    const x = new URL(u);
    let p = x.pathname;
    if (p.endsWith("/index.html")) p = p.slice(0, -"index.html".length);
    else if (/\.html?$/.test(p)) p = p.replace(/\.html?$/, "");
    if (p.length > 1 && p.endsWith("/")) p = p.slice(0, -1);
    return x.origin + p + x.search;
  } catch {
    return u;
  }
}

module.exports = { listPages, walkHtmlFiles, watchPage, siteRoot, repoRoot, qa };

// YouTube proxy fixtures shared by the sermons tests.
const YT_FIXTURE_IDS = ["LOADTESTvid1", "LOADTESTvid2", "LOADTESTvid3"];
function youtubeFixture(url) {
  const u = new URL(url);
  if (u.pathname.endsWith("/search")) {
    if (u.searchParams.get("eventType") === "live") return { items: [] };
    return { items: YT_FIXTURE_IDS.map((id) => ({ id: { videoId: id }, snippet: { title: "LOADTEST sermon " + id } })) };
  }
  const ids = (u.searchParams.get("id") || "").split(",").filter(Boolean);
  return {
    items: ids.map((id, i) => ({
      id,
      snippet: { title: "LOADTEST sermon " + id, publishedAt: "2026-12-0" + (i + 1) + "T16:00:00Z", thumbnails: {} },
      liveStreamingDetails: { actualStartTime: "2026-12-0" + (i + 1) + "T16:00:00Z" },
    })),
  };
}
// mode: "ok" (200 fixture), "403" (upstream permission error), "timeout" (never answers)
async function stubYoutubeProxy(page, mode) {
  await page.route("**/api/youtube/**", async (route) => {
    if (mode === "timeout") return; // left hanging; the page's 15s timeout fires
    if (mode === "403") {
      return route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ error: { message: "YouTube is unavailable right now" } }) });
    }
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(youtubeFixture(route.request().url())) });
  });
  await page.route(/^https:\/\/(www\.youtube\.com|i\.ytimg\.com)\//, (route) => route.abort());
}
module.exports.stubYoutubeProxy = stubYoutubeProxy;
module.exports.youtubeFixture = youtubeFixture;

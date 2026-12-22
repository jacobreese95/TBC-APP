// Shared helpers for the Playwright smoke tests.
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const repoRoot = path.resolve(__dirname, "..");
const qa = require("../qa.config.json");
const siteRoot = path.resolve(repoRoot, qa.siteRoot || ".");

// All HTML pages that belong to the site, as URL paths relative to the site root.
function listPages() {
  const out = execFileSync("git", ["ls-files", "*.html", "*.htm"], { cwd: repoRoot, encoding: "utf8" });
  const prefix = path.relative(repoRoot, siteRoot);
  return out.split("\n").filter(Boolean)
    .filter((f) => !prefix || f.startsWith(prefix + "/"))
    .map((f) => (prefix ? f.slice(prefix.length + 1) : f))
    .sort();
}

const isLocal = (url, baseURL) => url.startsWith(baseURL) || url.startsWith(baseURL.replace("127.0.0.1", "localhost"));

// Attach listeners that record console errors, uncaught exceptions and failed
// local requests. Returns the arrays, which fill as the page runs.
function watchPage(page, baseURL) {
  const consoleErrors = [];
  const pageErrors = [];
  const failedLocal = [];
  const failedExternal = [];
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
    (isLocal(req.url(), baseURL) ? failedLocal : failedExternal).push(line);
  });
  return { consoleErrors, pageErrors, failedLocal, failedExternal };
}

module.exports = { listPages, watchPage, siteRoot, repoRoot, qa };

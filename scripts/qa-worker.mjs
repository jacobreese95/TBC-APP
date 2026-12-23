// Test-only Worker entry used by Playwright (see scripts/wrangler.qa.jsonc).
// Wraps the real TBC-APP/worker.js unchanged. The only difference: Cloudflare's static
// assets redirect /page.html -> /page (and /dir/index.html -> /dir/). The app's own links
// and the login-redirect checks use the .html URLs, so when the asset server answers a
// page request with such a redirect, the redirect target is fetched internally and its
// body is returned with status 200 at the requested .html URL. /api/* requests are passed
// straight to the real Worker. Not deployed.
import worker, { httpsRedirect } from "../TBC-APP/worker.js";

const REDIRECTS = new Set([301, 302, 307, 308]);

export default {
  ...worker,
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    // Same plain-HTTP -> HTTPS 301 as the deployed Worker, which now runs before every asset.
    const https = httpsRedirect(request);
    if (https) return https;
    if (url.pathname.startsWith("/api/") || (request.method !== "GET" && request.method !== "HEAD")) {
      return worker.fetch(request, env, ctx);
    }
    let res = await env.ASSETS.fetch(request);
    for (let hops = 0; hops < 3 && REDIRECTS.has(res.status); hops++) {
      const loc = res.headers.get("location");
      if (!loc) break;
      const next = new URL(loc, url);
      if (next.origin !== url.origin) break;
      res = await env.ASSETS.fetch(new Request(next, request));
    }
    if (REDIRECTS.has(res.status)) return res;
    const headers = new Headers(res.headers);
    headers.delete("location");
    return new Response(request.method === "HEAD" ? null : res.body, { status: res.status, statusText: res.statusText, headers });
  },
};

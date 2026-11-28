/**
 * Cloudflare Worker: serves ./public and proxies the public FPL API.
 *
 * fantasy.premierleague.com sends no CORS headers, so the browser cannot call it
 * directly. public/app.js calls /api/... on this origin instead, and this Worker
 * forwards a small allow-list of read-only endpoints (wrangler.toml sends only
 * /api/* to the Worker; everything else is served straight from public/).
 */
const FPL_ORIGIN = "https://fantasy.premierleague.com";

// [path pattern, edge-cache seconds]
const ROUTES = [
  [/^\/api\/bootstrap-static\/$/, 300],
  [/^\/api\/entry\/\d+\/$/, 60],
  [/^\/api\/entry\/\d+\/history\/$/, 120],
  [/^\/api\/entry\/\d+\/event\/\d+\/picks\/$/, 60],
  [/^\/api\/event\/\d+\/live\/$/, 30],
  [/^\/api\/fixtures\/$/, 60],
  [/^\/api\/leagues-classic\/\d+\/standings\/$/, 60]
];

// Only these query parameters (numeric values) are forwarded.
const QUERY_OK = /^(\?(event|page_standings)=\d+)?$/;

function jsonError(status, message) {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" }
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (!url.pathname.startsWith("/api/")) {
      return env.ASSETS.fetch(request);
    }
    if (request.method !== "GET") {
      return jsonError(405, "Method not allowed");
    }

    const route = ROUTES.find(([pattern]) => pattern.test(url.pathname));
    if (!route || !QUERY_OK.test(url.search)) {
      return jsonError(404, "Unknown API endpoint");
    }
    const ttl = route[1];

    let upstream;
    try {
      upstream = await fetch(FPL_ORIGIN + url.pathname + url.search, {
        headers: {
          Accept: "application/json",
          "User-Agent": "Mozilla/5.0 (compatible; fpl-gameweek-dashboard)"
        },
        cf: { cacheTtl: ttl, cacheEverything: true }
      });
    } catch (err) {
      return jsonError(502, "Could not reach the FPL API");
    }

    // FPL answers 503 with plain text while it updates the game; pass the status through.
    const headers = new Headers();
    headers.set("Content-Type", upstream.headers.get("Content-Type") || "application/json");
    headers.set("Cache-Control", upstream.ok ? `public, max-age=${ttl}` : "no-store");
    return new Response(upstream.body, { status: upstream.status, headers });
  }
};

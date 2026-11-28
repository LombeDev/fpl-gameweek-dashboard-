/**
 * Cloudflare Pages Function: catch-all for /api/*  (same layout as the working my-light-fpl site).
 *
 * The browser never calls fantasy.premierleague.com (it sends no CORS headers). app.js calls
 * /api/... on this origin and this function forwards a small read-only allow-list.
 */
const FPL_ORIGIN = "https://fantasy.premierleague.com";
const UA = { "User-Agent": "fpl-site/1.0", Accept: "application/json" };

// [path pattern, edge-cache seconds]
const ROUTES = [
  [/^\/api\/bootstrap-static\/?$/, 300],
  [/^\/api\/entry\/\d{1,9}\/?$/, 60],
  [/^\/api\/entry\/\d{1,9}\/history\/?$/, 120],
  [/^\/api\/entry\/\d{1,9}\/event\/\d{1,2}\/picks\/?$/, 60],
  [/^\/api\/event\/\d{1,2}\/live\/?$/, 30],
  [/^\/api\/fixtures\/?$/, 60],
  [/^\/api\/leagues-classic\/\d{1,9}\/standings\/?$/, 60]
];

// Only these query parameters (numeric values) are forwarded.
const QUERY_OK = /^(\?(event|page_standings)=\d{1,3})?$/;

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" }
  });

export const onRequest = async ({ request }) => {
  if (request.method !== "GET") return json({ error: "Method not allowed." }, 405);

  const url = new URL(request.url);
  const route = ROUTES.find(([pattern]) => pattern.test(url.pathname));
  if (!route || !QUERY_OK.test(url.search)) return json({ error: "Not found." }, 404);
  const ttl = route[1];

  // FPL requires the trailing slash.
  const path = url.pathname.replace(/\/?$/, "/");

  try {
    const res = await fetch(`${FPL_ORIGIN}${path}${url.search}`, {
      headers: UA,
      cf: { cacheTtl: ttl, cacheEverything: true }
    });
    // FPL answers with a non-JSON 503 while it updates the game; pass the status through.
    return new Response(await res.text(), {
      status: res.status,
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": res.ok ? `public, max-age=${ttl}` : "no-store"
      }
    });
  } catch (err) {
    console.error(err);
    return json({ error: "Could not reach the FPL API." }, 502);
  }
};

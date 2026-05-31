// Edge hardening — reusable security helpers for MCP servers.
//
// - `isCrawler(request)` detects known search/scraper/AI crawler User-Agents.
//   It deliberately does NOT match generic HTTP clients (curl, python-httpx,
//   node-fetch, the federation bridge) — those are legitimate API callers gated by
//   auth, not by UA.
// - `robotsResponse()` serves a disallow-all robots.txt (also hardened).
// - `blockedResponse()` returns a hardened 403 for blocked crawlers.
// - `hardenHeaders(res)` adds security + no-index headers to any Response.
//
// createServer applies `hardenHeaders` to EVERY response it returns, so all hosts
// get security headers automatically. Hosts that serve their own non-kernel
// responses (e.g. robots.txt, a custom 403) can reuse these helpers directly.

/**
 * Well-known search-engine, scraper, and AI crawler User-Agents. Deliberately does
 * NOT match generic clients (curl, python-httpx, node-fetch, the federation bridge) —
 * those are legitimate API callers and are gated by auth, not by UA.
 */
const CRAWLER_UA =
  /(googlebot|bingbot|yandex(bot)?|baiduspider|duckduckbot|slurp|sogou|exabot|facebookexternalhit|facebot|twitterbot|linkedinbot|pinterest|semrushbot|ahrefsbot|mj12bot|dotbot|petalbot|bytespider|gptbot|claudebot|claude-web|ccbot|google-extended|anthropic-ai|perplexitybot|amazonbot|applebot|archive\.org_bot|ia_archiver)/i;

/** True when the request's User-Agent is a known crawler/scraper/AI bot. */
export function isCrawler(request: Request): boolean {
  const ua = request.headers.get("user-agent");
  return ua !== null && CRAWLER_UA.test(ua);
}

/** Disallow-all robots.txt response (also hardened). */
export function robotsResponse(): Response {
  return hardenHeaders(
    new Response("User-agent: *\nDisallow: /\n", {
      status: 200,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    }),
  );
}

/** 403 for blocked crawlers (also hardened). */
export function blockedResponse(): Response {
  return hardenHeaders(new Response("Forbidden\n", { status: 403 }));
}

/**
 * Return a copy of `res` with security and no-index headers applied. Rebuilds the
 * Response so headers are mutable even when the original's are immutable.
 *
 * Existing headers are preserved (`new Headers(res.headers)` copies them), so CORS
 * and Content-Type headers set upstream survive — only the security headers below
 * are added/overwritten.
 */
export function hardenHeaders(res: Response): Response {
  const headers = new Headers(res.headers);
  headers.set("Strict-Transport-Security", "max-age=63072000; includeSubDomains; preload");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("X-Frame-Options", "DENY");
  headers.set("X-Robots-Tag", "noindex, nofollow");
  headers.set("Referrer-Policy", "no-referrer");
  // These workers serve only JSON-RPC — no scripts, styles, images, or framing.
  // Lock the content model down completely; `frame-ancestors 'none'` complements XFO.
  headers.set("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'; base-uri 'none'");
  // No browser features are needed by an API; deny the high-risk ones.
  headers.set(
    "Permissions-Policy",
    "accelerometer=(), autoplay=(), camera=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), payment=(), usb=()",
  );
  // Server-to-server only — block cross-origin browser embedding/leakage.
  headers.set("Cross-Origin-Resource-Policy", "same-origin");
  // Don't advertise the runtime. CF may re-add `Server` at the edge, but we never
  // emit it ourselves (and any value copied from an upstream fetch is dropped).
  headers.delete("Server");
  return new Response(res.body, {
    status: res.status,
    statusText: res.statusText,
    headers,
  });
}

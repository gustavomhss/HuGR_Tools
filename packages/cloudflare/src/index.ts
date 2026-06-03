// @hugr/cloudflare — MCP server for Cloudflare API
// Entry point for Cloudflare Workers
//
// Routes:
//   /          → mega server (all 84 tools, backward compatible)
//   /dns       → DNS & Zones (12 tools)
//   /security  → Security (16 tools)
//   /workers   → Workers & Compute (14 tools)
//   /network   → Network (14 tools)
//   /intel     → Intelligence (13 tools)
//   /platform  → Platform & Admin (15 tools)

import { handleRequest as handleAll, health } from "./server.js";
import { dnsServer } from "./servers/dns.js";
import { securityServer } from "./servers/security.js";
import { workersServer } from "./servers/workers.js";
import { networkServer } from "./servers/network.js";
import { intelServer } from "./servers/intel.js";
import { platformServer } from "./servers/platform.js";
import {
  isCrawler,
  robotsResponse,
  blockedResponse,
  hardenHeaders,
  resolveRateLimitStore,
  preAuthSourceKey,
  DEFAULT_PRE_AUTH_GATE,
  MemoryRateLimitStore,
} from "@hugr/kernel/mcp";
import type { RateLimitStrategy } from "@hugr/kernel/mcp";

const domainServers: Record<string, (req: Request, env: Record<string, unknown>) => Promise<Response>> = {
  "/dns": dnsServer.handleRequest,
  "/security": securityServer.handleRequest,
  "/workers": workersServer.handleRequest,
  "/network": networkServer.handleRequest,
  "/intel": intelServer.handleRequest,
  "/platform": platformServer.handleRequest,
};

// Pre-auth abuse gate. Applied at the worker entry — BEFORE auth and before
// domain dispatch — so a single coarse per-IP flood ceiling covers every path
// (/health and all 7 sub-servers) at one chokepoint, instead of being repeated in
// each createServer config. Strategy is the Durable Object (a strict GLOBAL cap
// across CF isolates); resolveRateLimitStore degrades to the per-isolate memory
// store below when the binding is absent (local dev / tests) — never to "no limit".
const PRE_AUTH_STRATEGY: RateLimitStrategy = { kind: "durable", binding: "RATE_LIMITER" };
const preAuthFallback = new MemoryRateLimitStore();

export default {
  async fetch(
    request: Request,
    env: Record<string, unknown>,
  ): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;

    // robots.txt — disallow all crawlers.
    if (path === "/robots.txt") {
      return robotsResponse();
    }

    // Block known search/scraper/AI crawlers outright (defense-in-depth; generic
    // HTTP clients and the federation bridge are unaffected and still gated by auth).
    if (isCrawler(request)) {
      return blockedResponse();
    }

    // Pre-auth abuse gate: coarse per-source flood ceiling (300 req / 60 s per IP)
    // applied BEFORE the CPU/introspect cost of auth and before any dispatch — so
    // an unauthenticated bot cannot rack up work on /health or the MCP endpoints.
    // Blocked crawlers above never reach here; legitimate callers sit far below it.
    const rlStore = resolveRateLimitStore(PRE_AUTH_STRATEGY, env, preAuthFallback);
    const rl = await rlStore.consume(
      preAuthSourceKey(request),
      DEFAULT_PRE_AUTH_GATE.windowMs,
      DEFAULT_PRE_AUTH_GATE.maxRequests,
    );
    if (!rl.allowed) {
      return hardenHeaders(
        new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: null,
            error: {
              code: -32000,
              message: `Rate limit exceeded. Resets in ${rl.resetInSec}s.`,
              data: { error: "rate_limited", hint: "Wait before retrying." },
            },
          }),
          {
            status: 429,
            headers: { "Content-Type": "application/json", "Retry-After": String(rl.resetInSec) },
          },
        ),
      );
    }

    // Health check — short-circuit before domain dispatch.
    if (path === "/healthz" || path === "/health") {
      return hardenHeaders(await health(request));
    }

    // Route to domain-specific server if path matches exactly or as a prefix.
    // Exact match: /dns  →  dnsServer
    // Prefix match: /dns/tools/call  →  dnsServer (MCP sub-paths)
    //
    // No hardenHeaders wrap here: these handlers are kernel createServer instances,
    // which now harden every response at their own chokepoint (see @hugr/kernel/mcp).
    for (const [prefix, handler] of Object.entries(domainServers)) {
      if (path === prefix || path.startsWith(prefix + "/")) {
        return handler(request, env);
      }
    }

    // Default: mega server with all 84 tools (backward compatible).
    // Also a kernel createServer instance — already hardened at the kernel chokepoint.
    return handleAll(request, env);
  },
};

// Re-export the RateLimiter Durable Object class so the Workers runtime can
// instantiate it for the RATE_LIMITER binding (see [[durable_objects.bindings]]
// in wrangler.toml). Required by the durable pre-auth gate above — without this
// export wrangler errors on a binding to a missing class.
export { RateLimiter } from "@hugr/kernel/mcp";

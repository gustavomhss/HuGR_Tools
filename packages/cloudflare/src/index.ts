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
import { isCrawler, robotsResponse, blockedResponse, hardenHeaders } from "@hugr/kernel/mcp";

const domainServers: Record<string, (req: Request, env: Record<string, unknown>) => Promise<Response>> = {
  "/dns": dnsServer.handleRequest,
  "/security": securityServer.handleRequest,
  "/workers": workersServer.handleRequest,
  "/network": networkServer.handleRequest,
  "/intel": intelServer.handleRequest,
  "/platform": platformServer.handleRequest,
};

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

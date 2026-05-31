import { describe, it, expect, vi } from "vitest";
import { z } from "zod";
import {
  isCrawler,
  robotsResponse,
  blockedResponse,
  hardenHeaders,
} from "../../src/mcp/hardening.js";
import { createServer } from "../../src/mcp/server.js";
import type { ServerConfig } from "../../src/mcp/types.js";
import type { ToolModule } from "../../src/tool/types.js";
import type { IdentityProvider, User } from "../../src/ports/identity.js";

function req(ua?: string): Request {
  return new Request("https://x/", ua ? { headers: { "user-agent": ua } } : undefined);
}

describe("hardening — isCrawler", () => {
  it.each([
    "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
    "Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)",
    "GPTBot/1.0",
    "ClaudeBot/1.0",
    "Mozilla/5.0 (compatible; SemrushBot/7~bl)",
    "Mozilla/5.0 (compatible; AhrefsBot/7.0)",
    "facebookexternalhit/1.1",
  ])("blocks known crawler UA: %s", (ua) => {
    expect(isCrawler(req(ua))).toBe(true);
  });

  it.each([
    "curl/8.4.0",
    "python-httpx/0.27.0",
    "node-fetch/3.0",
    "HuGR-the host-Bridge/1.0",
    undefined,
  ])("does NOT block legit/generic client: %s", (ua) => {
    expect(isCrawler(req(ua))).toBe(false);
  });
});

describe("hardening — responses", () => {
  it("robots.txt disallows all and is hardened", async () => {
    const res = robotsResponse();
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("User-agent: *\nDisallow: /\n");
    expect(res.headers.get("X-Robots-Tag")).toBe("noindex, nofollow");
  });

  it("blocked response is 403 and hardened", () => {
    const res = blockedResponse();
    expect(res.status).toBe(403);
    expect(res.headers.get("X-Frame-Options")).toBe("DENY");
  });

  it("hardenHeaders adds all security headers and preserves body/status", async () => {
    const res = hardenHeaders(new Response("body", { status: 401, statusText: "Unauthorized" }));
    expect(res.status).toBe(401);
    expect(await res.text()).toBe("body");
    expect(res.headers.get("Strict-Transport-Security")).toContain("max-age=63072000");
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(res.headers.get("X-Frame-Options")).toBe("DENY");
    expect(res.headers.get("X-Robots-Tag")).toBe("noindex, nofollow");
    expect(res.headers.get("Referrer-Policy")).toBe("no-referrer");
    expect(res.headers.get("Content-Security-Policy")).toContain("default-src 'none'");
    expect(res.headers.get("Content-Security-Policy")).toContain("frame-ancestors 'none'");
    expect(res.headers.get("Permissions-Policy")).toContain("microphone=()");
    expect(res.headers.get("Cross-Origin-Resource-Policy")).toBe("same-origin");
  });

  it("hardenHeaders strips a leaky Server header", () => {
    const res = hardenHeaders(
      new Response("ok", { status: 200, headers: { Server: "cloudflare" } }),
    );
    expect(res.headers.get("Server")).toBeNull();
  });

  it("hardenHeaders preserves pre-existing headers (e.g. CORS)", () => {
    const original = new Response("ok", {
      status: 200,
      headers: {
        "Content-Type": "application/json",
        "Access-Control-Allow-Origin": "https://app.com",
      },
    });
    const res = hardenHeaders(original);
    expect(res.headers.get("Content-Type")).toBe("application/json");
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("https://app.com");
    expect(res.headers.get("X-Frame-Options")).toBe("DENY");
  });
});

// ── createServer applies security headers at the chokepoint ────────────────────

function makeUser(plan: User["plan"] = "pro", id = "u1"): User {
  return { id, plan, scopes: ["hugr:tools"] };
}

function makeIdentity(user: User = makeUser()): IdentityProvider {
  return { authenticate: vi.fn().mockResolvedValue(user) };
}

const echoTool: ToolModule = {
  name: "echo",
  description: "Echoes input",
  schema: z.object({ message: z.string() }),
  handler: async ({ message }) => ({ content: `echo: ${message}` }),
};

function makeConfig(overrides: Partial<ServerConfig<unknown>> = {}): ServerConfig<unknown> {
  return {
    name: "test-server",
    version: "1.0.0",
    identity: makeIdentity(),
    tools: [echoTool],
    buildProvider: () => ({}),
    ...overrides,
  };
}

function post(method: string, params?: Record<string, unknown>, origin?: string): Request {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (origin) headers["Origin"] = origin;
  return new Request("https://mcp.example.com", {
    method: "POST",
    headers,
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
}

function expectHardened(res: Response): void {
  expect(res.headers.get("Strict-Transport-Security")).toContain("max-age=63072000");
  expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
  expect(res.headers.get("X-Frame-Options")).toBe("DENY");
  expect(res.headers.get("X-Robots-Tag")).toBe("noindex, nofollow");
  expect(res.headers.get("Referrer-Policy")).toBe("no-referrer");
}

describe("hardening — createServer chokepoint", () => {
  it("hardens success responses (tools/call)", async () => {
    const server = createServer(makeConfig());
    const res = await server.handleRequest(
      post("tools/call", { name: "echo", arguments: { message: "hi" } }),
      {},
    );
    expect(res.status).toBe(200);
    expectHardened(res);
  });

  it("hardens initialize responses", async () => {
    const server = createServer(makeConfig());
    const res = await server.handleRequest(post("initialize"), {});
    expectHardened(res);
  });

  it("hardens CORS preflight (OPTIONS) responses", async () => {
    const server = createServer(makeConfig());
    const res = await server.handleRequest(
      new Request("https://mcp.example.com", { method: "OPTIONS" }),
      {},
    );
    expect(res.status).toBe(204);
    expectHardened(res);
  });

  it("hardens error responses (unknown method)", async () => {
    const server = createServer(makeConfig());
    const res = await server.handleRequest(post("no_such_method"), {});
    expect(res.status).toBe(400);
    expectHardened(res);
  });

  it("hardens auth-rejection responses without dropping CORS headers", async () => {
    const badIdentity: IdentityProvider = {
      authenticate: vi.fn().mockRejectedValue(
        Object.assign(new Error("nope"), { code: "auth_invalid" }),
      ),
    };
    const server = createServer(makeConfig({ identity: badIdentity }));
    const res = await server.handleRequest(post("tools/call"), {});
    expectHardened(res);
    // CORS header (wildcard default) survives the hardening rebuild.
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
  });
});

import { describe, it, expect } from "vitest";
import { isCrawler, robotsResponse, blockedResponse, hardenHeaders } from "./hardening.js";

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
  it("robots.txt disallows all", async () => {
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
  });
});

import { describe, it, expect, vi, afterEach } from "vitest";
import { webhookRegistrationCheckHandler } from "./handler.js";
import { VercelClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function mockApiResponse(data: unknown) {
  return vi.fn(async () => new Response(JSON.stringify(data), { status: 200, headers: { "Content-Type": "application/json" } }));
}

function makeCtx(): ToolContext<VercelClient> {
  return { provider: new VercelClient({ apiToken: "vercel_test_token_for_unit_tests" }), user: { id: "test", plan: "enterprise" as const, scopes: [] }, clock: { now: () => Date.now() } };
}

describe("webhookRegistrationCheckHandler", () => {
  it("REGISTRATION_OK_ESCALATE_RECEIVER — webhook exists with events", async () => {
    let callCount = 0;
    globalThis.fetch = vi.fn(async () => {
      callCount++;
      if (callCount === 1) {
        return new Response(JSON.stringify({
          webhooks: [{ id: "wh_abc123", url: "https://api.example.com/hooks/vercel", events: ["deployment.created", "deployment.error"], teamId: "team_xyz", createdAt: 1700000000000 }],
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify({
        id: "wh_abc123", url: "https://api.example.com/hooks/vercel", events: ["deployment.created", "deployment.error"], teamId: "team_xyz", createdAt: 1700000000000,
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await webhookRegistrationCheckHandler(
      { webhook_url: "https://api.example.com/hooks/vercel", team_id: "team_xyz" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    // Verdict (L33-L39 StringLiteral)
    expect(result.content).toContain("REGISTRATION_OK_ESCALATE_RECEIVER");
    // Events
    expect(result.content).toContain("deployment.created");
    expect(result.content).toContain("deployment.error");
    expect(result.content).toContain("wh_abc123");
    // Section headers (L128-L140 StringLiteral)
    expect(result.content).toContain("## Webhook Registration Status");
    expect(result.content).toContain("## Event Subscriptions");
    expect(result.content).toContain("## Escalation Verdict");
    // KV labels (L49-L53 StringLiteral)
    expect(result.content).toContain("URL: https://api.example.com/hooks/vercel");
    expect(result.content).toContain("Registered: Yes");
    expect(result.content).toContain("Webhook ID: wh_abc123");
    expect(result.content).toContain("Team: team_xyz");
    // Created line (L46 ConditionalExpression)
    expect(result.content).toContain("days ago");
    expect(result.content).not.toContain("Created: N/A");
    // Context line (L124 StringLiteral, ConditionalExpression)
    expect(result.content).toContain("Webhook registration check for https://api.example.com/hooks/vercel");
    expect(result.content).toContain("2 event subscription");
    expect(result.content).toContain("found");
    // Event list format (L58 StringLiteral)
    expect(result.content).toContain("- deployment.created");
    expect(result.content).toContain("- deployment.error");
    // Verdict section (L66-L70 StringLiteral)
    expect(result.content).toContain("Verdict: REGISTRATION_OK_ESCALATE_RECEIVER");
    expect(result.content).toContain("Action: Registration is correct. Escalate delivery failures to the team owning the receiver endpoint.");
    // Hints
    expect(result.hints.length).toBeGreaterThanOrEqual(4);
    expect(result.hints.some(h => h.includes("escalate"))).toBe(true);
    expect(result.hints.some(h => h.includes("2 events subscribed"))).toBe(true);
    expect(result.hints.some(h => h.includes("Webhook delivery requires"))).toBe(true);
    expect(result.hints.some(h => h.includes("Supported event types"))).toBe(true);
    expect(result.hints.some(h => h.includes("Vercel does not expose webhook delivery attempt logs"))).toBe(true);
    // Should NOT have missing/misconfigured hints
    expect(result.hints.some(h => h.includes("No webhook registered"))).toBe(false);
    expect(result.hints.some(h => h.includes("zero event subscriptions"))).toBe(false);
    // createdAt 1700000000000 (Nov 2023) is >365 days from test date (Mar 2026), so old hint WILL fire
    expect(result.hints.some(h => h.includes("actively maintained"))).toBe(true);
    // Mutation kills
    expect(result.content).not.toContain("Stryker was here");

    // ── Mutation: StringLiteral (.join) — verify section ordering ──
    expect(result.content.indexOf("## Webhook Registration Status")).toBeLessThan(result.content.indexOf("## Event Subscriptions"));
    expect(result.content.indexOf("## Event Subscriptions")).toBeLessThan(result.content.indexOf("## Escalation Verdict"));
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(50);
    for (const hint of result.hints) { expect(typeof hint).toBe("string"); expect(hint.length).toBeGreaterThan(10); }
    expect(result).toHaveProperty("content");
    expect(result).toHaveProperty("hints");
    expect(result).toHaveProperty("pagination");
  });

  it("raises error when LIST webhooks returns HTTP 500", async () => {
    globalThis.fetch = vi.fn(async () => new Response("Internal Server Error", { status: 500 }));
    await expect(webhookRegistrationCheckHandler({ webhook_url: "https://api.example.com/hooks/vercel" }, makeCtx())).rejects.toThrow();
  });

  it("REGISTRATION_MISSING — URL not in list", async () => {
    globalThis.fetch = mockApiResponse({
      webhooks: [{ id: "wh_other", url: "https://api.other.com/hooks/vercel", events: ["deployment.created"], teamId: "team_xyz", createdAt: 1700000000000 }],
    });

    const result = await webhookRegistrationCheckHandler({ webhook_url: "https://api.example.com/hooks/vercel" }, makeCtx());
    expect(result.content).toContain("REGISTRATION_MISSING");
    expect(result.content).toContain("Registered: No");
    expect(result.content).toContain("Verdict: REGISTRATION_MISSING");
    expect(result.content).toContain("Action: No webhook registered for this URL");
    // L50: Webhook ID: N/A (StringLiteral)
    expect(result.content).toContain("Webhook ID: N/A");
    // L46: daysSinceCreation === 0 => Created: N/A
    expect(result.content).toContain("Created: N/A");
    // L57: empty events => (none)
    expect(result.content).toContain("(none)");
    // L124: 0 event subscriptions
    expect(result.content).toContain("0 event subscription");
    // L52: no team_id => personal account
    expect(result.content).toContain("Team: personal account");
    // Hints (L151-L155)
    expect(result.hints.some(h => h.includes("create the missing registration"))).toBe(true);
    expect(result.hints.some(h => h.includes("Do NOT wake the receiver team"))).toBe(true);
    expect(result.hints.some(h => h.includes("escalate"))).toBe(false);
    expect(result.hints.some(h => h.includes("zero event subscriptions"))).toBe(false);
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
  });

  it("REGISTRATION_MISCONFIGURED_NO_EVENTS — registered but empty events", async () => {
    let callCount = 0;
    globalThis.fetch = vi.fn(async () => {
      callCount++;
      if (callCount === 1) {
        return new Response(JSON.stringify({
          webhooks: [{ id: "wh_abc123", url: "https://api.example.com/hooks/vercel", events: [], teamId: "team_xyz", createdAt: 1700000000000 }],
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify({
        id: "wh_abc123", url: "https://api.example.com/hooks/vercel", events: [], teamId: "team_xyz", createdAt: 1700000000000,
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await webhookRegistrationCheckHandler(
      { webhook_url: "https://api.example.com/hooks/vercel", team_id: "team_xyz" },
      makeCtx(),
    );
    // L39: !hasEvents => REGISTRATION_MISCONFIGURED_NO_EVENTS
    expect(result.content).toContain("REGISTRATION_MISCONFIGURED_NO_EVENTS");
    expect(result.content).toContain("(none)");
    expect(result.content).toContain("Registered: Yes");
    expect(result.content).toContain("Webhook ID: wh_abc123");
    expect(result.content).toContain("Verdict: REGISTRATION_MISCONFIGURED_NO_EVENTS");
    expect(result.content).toContain("Action: Registration exists but has no event subscriptions");
    expect(result.content).toContain("0 event subscription");
    // L156-L159: misconfigured hint
    expect(result.hints.some(h => h.includes("zero event subscriptions") || h.includes("Add the required event types"))).toBe(true);
    expect(result.hints.some(h => h.includes("escalate to the team"))).toBe(false);
    expect(result.hints.some(h => h.includes("No webhook registered"))).toBe(false);
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
  });

  it("fires old webhook hint when registered >365 days ago", async () => {
    const oldCreatedAt = Date.now() - 400 * 86400000;
    let callCount = 0;
    globalThis.fetch = vi.fn(async () => {
      callCount++;
      if (callCount === 1) {
        return new Response(JSON.stringify({
          webhooks: [{ id: "wh_old", url: "https://old.example.com/hook", events: ["deployment.created"], teamId: "team_xyz", createdAt: oldCreatedAt }],
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify({ id: "wh_old", url: "https://old.example.com/hook", events: ["deployment.created"], teamId: "team_xyz", createdAt: oldCreatedAt }), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await webhookRegistrationCheckHandler(
      { webhook_url: "https://old.example.com/hook", team_id: "team_xyz" },
      makeCtx(),
    );
    expect(result.content).toContain("REGISTRATION_OK_ESCALATE_RECEIVER");
    // L166-L169: daysSinceCreation > 365 (ConditionalExpression, EqualityOperator)
    expect(result.hints.some(h => h.includes("actively maintained"))).toBe(true);
    expect(result.hints.some(h => h.includes("decommissioned"))).toBe(true);
    // L46: daysSinceCreation > 0 => shows days ago
    expect(result.content).toContain("days ago");
    expect(result.content).not.toContain("Created: N/A");
    // L29-L30: computeDaysSinceCreation (ArithmeticOperator, BlockStatement)
    const daysMatch = result.content.match(/Created: (\d+) days ago/);
    expect(daysMatch).not.toBeNull();
    const days = parseInt(daysMatch![1]!);
    expect(days).toBeGreaterThanOrEqual(399);
    expect(days).toBeLessThanOrEqual(401);
    // L124: singular vs plural (ConditionalExpression)
    expect(result.content).toContain("1 event subscription ");
    expect(result.content).not.toContain("1 event subscriptions ");
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
  });

  it("singular/plural event subscription text is correct for 1 event", async () => {
    let callCount = 0;
    globalThis.fetch = vi.fn(async () => {
      callCount++;
      if (callCount === 1) {
        return new Response(JSON.stringify({
          webhooks: [{ id: "wh_one", url: "https://one.example.com/hook", events: ["deployment.created"], teamId: "team_xyz", createdAt: Date.now() - 86400000 }],
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify({ id: "wh_one", url: "https://one.example.com/hook", events: ["deployment.created"], teamId: "team_xyz", createdAt: Date.now() - 86400000 }), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await webhookRegistrationCheckHandler(
      { webhook_url: "https://one.example.com/hook", team_id: "team_xyz" },
      makeCtx(),
    );
    // L124: eventCount === 1 ? "" : "s"
    expect(result.content).toContain("1 event subscription found");
    expect(result.content).not.toContain("1 event subscriptions found");
    expect(result.content).toContain("- deployment.created");
    // The hint (not content) mentions "1 events subscribed"
    expect(result.hints.some(h => h.includes("1 events subscribed"))).toBe(true);
  });

  it("shows personal account when team_id is not provided", async () => {
    // API returns flat array; include an unrelated webhook so list is non-empty
    globalThis.fetch = mockApiResponse([
      { id: "wh_other", url: "https://other.example.com/hook", events: ["deployment.created"], teamId: "team_xyz", createdAt: 1700000000000 },
    ]);
    const result = await webhookRegistrationCheckHandler({ webhook_url: "https://api.example.com/hooks/vercel" }, makeCtx());
    // L52: teamId ?? "personal account"
    expect(result.content).toContain("Team: personal account");
    expect(result.content).toContain("REGISTRATION_MISSING");
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    expect(result.content.length).toBeGreaterThan(20);
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
  });

  it("fetches webhook detail on match and uses it for assessment", async () => {
    const recentCreatedAt = Date.now() - 2 * 86400000;
    let callCount = 0;
    globalThis.fetch = vi.fn(async () => {
      callCount++;
      if (callCount === 1) {
        return new Response(JSON.stringify({
          webhooks: [
            { id: "wh_match", url: "https://match.example.com/hook", events: ["project.created"], teamId: "team_abc", createdAt: recentCreatedAt },
            { id: "wh_other", url: "https://other.example.com/hook", events: ["deployment.error"], teamId: "team_abc", createdAt: 1700000000000 },
          ],
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify({
        id: "wh_match", url: "https://match.example.com/hook", events: ["project.created", "domain.created"], teamId: "team_abc", createdAt: recentCreatedAt,
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await webhookRegistrationCheckHandler(
      { webhook_url: "https://match.example.com/hook", team_id: "team_abc" },
      makeCtx(),
    );
    expect(callCount).toBe(2);
    expect(result.content).toContain("wh_match");
    expect(result.content).not.toContain("wh_other");
    expect(result.content).toContain("project.created");
    expect(result.content).toContain("domain.created");
    expect(result.content).toContain("2 event subscription");
    expect(result.content).toContain("REGISTRATION_OK_ESCALATE_RECEIVER");
    expect(result.content).toContain("Team: team_abc");
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
  });

  it("skips detail fetch when no URL match found", async () => {
    let detailFetched = false;
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : String(input);
      if (urlStr.includes("/v1/webhooks/")) detailFetched = true;
      return new Response(JSON.stringify({
        webhooks: [{ id: "wh_nomatch", url: "https://nomatch.example.com/hook", events: ["deployment.created"], teamId: "team_xyz", createdAt: 1700000000000 }],
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await webhookRegistrationCheckHandler({ webhook_url: "https://wanted.example.com/hook" }, makeCtx());
    // L89-L101: !matched => skip detail
    expect(result.content).toContain("REGISTRATION_MISSING");
    expect(result.content).toContain("Registered: No");
    expect(result.content).toContain("Webhook ID: N/A");
    expect(result.content).toContain("Created: N/A");
    expect(result.content).toContain("(none)");
  });

  it("team_id is passed to list API when provided", async () => {
    let capturedUrl = "";
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = input instanceof Request ? input.url : String(input);
      if (urlStr.includes("/v1/webhooks")) capturedUrl = urlStr;
      // API returns flat array; include an unrelated webhook so list is non-empty
      return new Response(JSON.stringify([
        { id: "wh_other", url: "https://other.example.com/hook", events: ["deployment.created"], teamId: "team_qrs", createdAt: 1700000000000 },
      ]), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    const result = await webhookRegistrationCheckHandler({ webhook_url: "https://test.com/hook", team_id: "team_qrs" }, makeCtx());
    // L19-L20: team_id in query params
    expect(capturedUrl).toContain("teamId=team_qrs");
    expect(result.content).toContain("REGISTRATION_MISSING");
  });
});

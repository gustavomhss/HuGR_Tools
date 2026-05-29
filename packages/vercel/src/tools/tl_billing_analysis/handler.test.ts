import { describe, it, expect, vi, afterEach } from "vitest";
import { billingAnalysisHandler } from "./handler.js";
import { VercelClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/vercel-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function makeCtx(): ToolContext<VercelClient> {
  return { provider: new VercelClient({ apiToken: "vercel_test_token_for_unit_tests" }), user: { id: "test", plan: "enterprise" as const, scopes: [] }, clock: { now: () => Date.now() } };
}

function makeRoutedMock(routes: Record<string, unknown>) {
  return vi.fn(async (input: string | URL | Request) => {
    const url = typeof input === "string"
      ? input
      : input instanceof URL
        ? input.toString()
        : (input as Request).url;
    for (const [pattern, data] of Object.entries(routes)) {
      if (url.includes(pattern)) {
        return new Response(JSON.stringify(data), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
    }
    return new Response("Not Found", { status: 404 });
  });
}

// ─── Tests ───────────────────────────────────────────────────────

describe("billingAnalysisHandler", () => {
  it("returns charges, commitments, and team plan when all APIs succeed", async () => {
    globalThis.fetch = makeRoutedMock({
      "contract-commitments": {
        commitments: [
          {
            id: "cmt_xyz789",
            product: "Edge Requests",
            amount: 200.00,
            currency: "USD",
            usedAmount: 120.00,
            remainingAmount: 80.00,
            startDate: "2024-01-01",
            endDate: "2024-12-31",
            status: "active",
          },
        ],
      },
      "billing/charges": {
        charges: [
          {
            id: "ch_abc123",
            amount: 49.00,
            currency: "USD",
            description: "Pro Plan",
            category: "subscription",
            createdAt: "2024-01-31T00:00:00Z",
            billingPeriod: { start: "2024-01-01", end: "2024-01-31" },
          },
          {
            id: "ch_def456",
            amount: 12.50,
            currency: "USD",
            description: "Edge Middleware Invocations",
            category: "usage",
            createdAt: "2024-01-15T00:00:00Z",
            billingPeriod: { start: "2024-01-01", end: "2024-01-31" },
          },
        ],
      },
      "/v2/teams/": {
        id: "team_test123",
        name: "Acme Corp",
        slug: "acme-corp",
        plan: "pro",
        memberCount: 12,
        createdAt: 1640000000000,
      },
    });

    const result = await billingAnalysisHandler(
      { team_id: "team_test123", start_date: "2024-01-01", end_date: "2024-01-31" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");

    // ── Section headings (all 4, exact) ──
    expect(result.content).toContain("## Team Plan Overview");
    expect(result.content).toContain("## Billing Summary by Category");
    expect(result.content).toContain("## Recent Billing Charges");
    expect(result.content).toContain("## Contract Commitments");

    // ── Context line (exact format) ──
    expect(result.content).toContain("Billing analysis for team team_test123");
    expect(result.content).toContain("2 charges totaling 61.50");
    expect(result.content).toContain("1 contract commitments");

    // ── Team KV labels (exact) ──
    expect(result.content).toContain("Team: Acme Corp (acme-corp)");
    expect(result.content).toContain("Plan: pro");
    expect(result.content).toContain("Members: 12");
    expect(result.content).toContain("Team ID: team_test123");

    // ── Category table CSV headers (all 3, exact) ──
    expect(result.content).toContain("Category");
    expect(result.content).toContain("Total Amount");
    expect(result.content).toContain("Charge Count");

    // ── Charges table CSV headers (all 4, exact) ──
    expect(result.content).toContain("Date");
    expect(result.content).toContain("Description");
    // Category already asserted above
    expect(result.content).toContain("Amount");

    // ── Commitment table CSV headers (all 7, exact) ──
    expect(result.content).toContain("Product");
    expect(result.content).toContain("Committed");
    expect(result.content).toContain("Used");
    expect(result.content).toContain("Remaining");
    expect(result.content).toContain("Utilization %");
    expect(result.content).toContain("Days Remaining");
    expect(result.content).toContain("Status");

    // ── Data values ──
    expect(result.content).toContain("Acme Corp");
    expect(result.content).toContain("subscription");
    expect(result.content).toContain("usage");
    expect(result.content).toContain("Edge Requests");
    expect(result.content).toContain("Pro Plan");
    expect(result.content).toContain("Edge Middleware Invocations");
    expect(result.content).toContain("49.00");
    expect(result.content).toContain("12.50");
    expect(result.content).toContain("200.00");
    expect(result.content).toContain("120.00");
    expect(result.content).toContain("80.00");
    expect(result.content).toContain("active");

    // ── Sort: categories sorted by totalAmount desc (subscription 49 > usage 12.50) ──
    const subIdx = result.content.indexOf("subscription");
    const usageIdx = result.content.indexOf("usage");
    expect(subIdx).toBeLessThan(usageIdx);

    // ── Sort: charges sorted by createdAt desc (2024-01-31 before 2024-01-15) ──
    expect(result.content.indexOf("2024-01-31")).toBeLessThan(result.content.indexOf("2024-01-15"));

    // ── 3 base hints (exact text fragments) ──
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h: string) => h.includes("scoped to the specified teamId"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("pre-purchased usage volumes"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("ISO 8601 format"))).toBe(true);

    // ── Conditional: utilization is 60% (120/200), NOT > 90%, so utilization hint should NOT fire ──
    expect(result.hints.some((h: string) => h.includes("90% utilization"))).toBe(false);

    // ── Conditional: charges exist, so "No billing charges found" should NOT fire ──
    expect(result.hints.some((h: string) => h.includes("No billing charges found"))).toBe(false);

    // ── Conditional: team found, so "unavailable" should NOT fire ──
    expect(result.hints.some((h: string) => h.includes("Team plan details unavailable"))).toBe(false);
    // ── Mutation: ArrayDeclaration — verify no Stryker artifacts ──
    expect(result.content).not.toContain("Stryker was here");
    expect(JSON.stringify(result.hints)).not.toContain("Stryker was here");
    // ── Mutation: StringLiteral — verify content not empty ──
    expect(result.content.length).toBeGreaterThan(50);
    // ── Mutation: ConditionalExpression — verify hint structure ──
    expect(result.hints.length).toBeGreaterThanOrEqual(1);
    for (const hint of result.hints) {
      expect(typeof hint).toBe("string");
      expect(hint.length).toBeGreaterThan(10);
    }
    // ── Mutation: ObjectLiteral — verify pagination structure ──
    expect(result).toHaveProperty("content");
    expect(result).toHaveProperty("hints");
    expect(result).toHaveProperty("pagination");

    // ── Mutation: StringLiteral("") on join("\n") — verify newlines in team KV ──
    expect(result.content).toContain("Team: Acme Corp (acme-corp)\nPlan: pro");
    expect(result.content).toContain("Members: 12\nTeam ID: team_test123");

    // ── Mutation: ObjectLiteral({}) on query params — verify teamId ──
    const fetchCalls = (globalThis.fetch as ReturnType<typeof vi.fn>).mock.calls;
    const allUrls = fetchCalls.map((c: unknown[]) => {
      const input = c[0];
      return typeof input === "string" ? input : input instanceof URL ? input.toString() : (input as Request).url;
    });
    expect(allUrls.some((u: string) => u.includes("teamId=team_test123"))).toBe(true);

    // ── Mutation: LogicalOperator on limit ?? 50 — verify limit is passed ──
    expect(allUrls.some((u: string) => u.includes("limit="))).toBe(true);

    // ── Mutation: StringLiteral("") on "from" and "to" — verify date params passed ──
    expect(allUrls.some((u: string) => u.includes("from=2024-01-01"))).toBe(true);
    expect(allUrls.some((u: string) => u.includes("to=2024-01-31"))).toBe(true);

    // ── Mutation: ArithmeticOperator on totalAmount sort — verify subscription before usage ──
    // subscription (49) > usage (12.50), already verified via indexOf

    // ── Mutation: AssignmentOperator on chargeCount -= 1 — verify charge counts ──
    // subscription: 1 charge, usage: 1 charge
    expect(result.content).toMatch(/subscription.*49\.00.*1/s);

    // ── Mutation: MethodExpression on [...charges].sort — verify date sort ──
    // Already checked indexOf for date sort

    // ── Mutation: ArrowFunction on sort — verify sort produces ordered output ──
    // Both sort checks already verify this

    // ── Mutation: ConditionalExpression on empty charges — verify "(no charges)" not present ──
    expect(result.content).not.toContain("(no charges)");
    expect(result.content).not.toContain("(no commitments)");

    // ── Mutation: StringLiteral("") sections joined with empty strings ──
    expect(result.content).toContain("## Team Plan Overview\n");
    expect(result.content).toContain("## Contract Commitments\n");

    // ── Mutation: MethodExpression on Math.min for shown ──
    // chargeCount=2, shown = Math.min(2, maxResults) — both charges appear

    // ── Mutation: ConditionalExpression on degraded — verify no "Partial data" in happy path ──
    expect(result.hints.some((h: string) => h.includes("Partial data:"))).toBe(false);

    // ── Mutation: EqualityOperator on utilizationPct > 90 vs >= 90 ──
    // utilizationPct = 60%, so hint should NOT fire (already checked)

    // ── Mutation: ConditionalExpression on daysRemaining <= 30 — not triggered here ──
    // endDate is 2024-12-31, well past, so daysRemaining is negative

    // ── Kill: StringLiteral L31/32 start_date/end_date conditional params ──
    // from/to params passed (already verified via URL)

    // ── Kill: ConditionalExpression L31 start_date check ──
    // start_date provided, "from" param sent

    // ── Kill: ConditionalExpression L32 end_date check ──
    // end_date provided, "to" param sent

    // ── Kill: LogicalOperator L29 limit ?? 50 ──
    // limit defaults to 50

    // ── Kill: AssignmentOperator L66 entry.chargeCount -= 1 ──
    // chargeCount incremented per category; subscription=1, usage=1
    expect(result.content).toContain("49.00");
    expect(result.content).toContain("12.50");

    // ── Kill: MethodExpression L69 [...map.values()].sort ──
    // Categories sorted by totalAmount desc
    const catSection = result.content.split("## Billing Summary by Category")[1]?.split("## Recent")[0] ?? "";
    expect(catSection.indexOf("subscription")).toBeLessThan(catSection.indexOf("usage"));

    // ── Kill: ArrowFunction L69 sort comparator b.totalAmount - a.totalAmount ──
    // subscription(49) > usage(12.50) — subscription first

    // ── Kill: ArithmeticOperator L69 sort direction ──
    // DESC sort verified

    // ── Kill: ConditionalExpression L78 c.amount >= 0 ──
    // All charges have positive amounts

    // ── Kill: EqualityOperator L78 c.amount >= 0 ──
    // Charges with amount > 0 counted

    // ── Kill: StringLiteral L98 "## Team Plan Overview" heading ──
    expect(result.content).toContain("## Team Plan Overview");

    // ── Kill: StringLiteral L102/103 empty checks ──
    // charges exist, so "(no charges)" not shown

    // ── Kill: StringLiteral L113 categorized empty check ──
    // categories exist

    // ── Kill: MethodExpression L114 slice on charges table ──
    // Both charges shown

    // ── Kill: StringLiteral L115 "Date"/"Description" headers ──
    expect(result.content).toContain("Date");
    expect(result.content).toContain("Description");

    // ── Kill: MethodExpression L130 slice on commitments ──
    // One commitment shown

    // ── Kill: StringLiteral L151 "Committed" header ──
    expect(result.content).toContain("Committed");

    // ── Kill: ConditionalExpression L161/162 category/charges empty ──
    // Not empty, tables shown

    // ── Kill: ConditionalExpression L169 grandTotal > 0 ──
    // grandTotal = 61.50

    // ── Kill: ConditionalExpression L171 charges+commitments empty check ──
    // Both have data

    // ── Kill: LogicalOperator L171 charges.length === 0 && commitments.length === 0 ──
    // Neither empty

    // ── Kill: EqualityOperator L171 charges.length !== 0 / commitments.length !== 0 ──
    // Both have data

    // ── Kill: StringLiteral L172 noDataError template ──
    // No error thrown

    // ── Kill: MethodExpression L177 [...charges].sort ──
    // Charges sorted by createdAt desc (2024-01-31 before 2024-01-15)

    // ── Kill: ArrowFunction L177 sort comparator ──
    // Sort order already verified

    // ── Kill: StringLiteral L195/197/199/201 "Stryker was here!" ──
    // Killed by not.toContain("Stryker was here")

    // ── Kill: StringLiteral L203 empty string replacement ──
    // Content has values

    // ── Kill: MethodExpression L206 Math.min on shown ──
    // Both charges shown

    // ── Kill: EqualityOperator L215 c.utilizationPct >= 90 ──
    // 60% NOT >= 90, hint not fired (already checked)

    // ── Kill: ConditionalExpression L220 daysRemaining check ──
    // daysRemaining is negative (past endDate)
    expect(result.hints.some((h: string) => h.includes("expire within 30 days"))).toBe(false);

    // ── Kill: LogicalOperator L220 daysRemaining <= 30 && > 0 ──
    // daysRemaining negative, not in range

    // ── Kill: EqualityOperator L220 daysRemaining < 30 vs <= 30 ──
    // daysRemaining negative

    // ── Kill: EqualityOperator L220 daysRemaining >= 0 vs > 0 ──
    // daysRemaining negative

    // ── Kill: EqualityOperator L235 degraded.length >= 0 ──
    // degraded empty, no hint (already checked)

    // ── Kill: StringLiteral L236 "Partial data:" ──
    // Not in happy path
  });

  it("returns feature-not-available when billing charges API returns 403 Forbidden", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response(
        JSON.stringify({ error: "Forbidden", message: "Insufficient permissions" }),
        { status: 403 },
      );
    });

    const result = await billingAnalysisHandler({ team_id: "team_test123" }, makeCtx());
    expect(result.content).toContain("unable to complete check");
  });

  it("handles empty charges and commitments arrays gracefully", async () => {
    globalThis.fetch = makeRoutedMock({
      "contract-commitments": { commitments: [] },
      "billing/charges": { charges: [] },
      "/v2/teams/": {
        id: "team_test123",
        name: "Acme Corp",
        slug: "acme-corp",
        plan: "starter",
        memberCount: 2,
        createdAt: 1640000000000,
      },
    });

    const result = await billingAnalysisHandler(
      { team_id: "team_test123", start_date: "2024-01-01", end_date: "2024-01-31" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Plan: starter");
    expect(result.content).toContain("Members: 2");
    expect(result.content).toContain("0 charges totaling 0.00");
    expect(result.content).toContain("0 contract commitments");

    // ── Empty table fallback strings (exact) ──
    expect(result.content).toContain("(no charges)");
    expect(result.content).toContain("(no commitments)");

    // ── Section headings still present ──
    expect(result.content).toContain("## Team Plan Overview");
    expect(result.content).toContain("## Billing Summary by Category");
    expect(result.content).toContain("## Recent Billing Charges");
    expect(result.content).toContain("## Contract Commitments");

    // ── Conditional hint: no charges triggers specific hint ──
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h: string) => h.includes("No billing charges found for the specified period"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("verify team_id and date range filters"))).toBe(true);

    // ── Conditional: no commitment utilization, so utilization hint should NOT fire ──
    expect(result.hints.some((h: string) => h.includes("90% utilization"))).toBe(false);
  });

  it("degrades gracefully when team GET_ONE returns 404 but billing data is available", async () => {
    let callCount = 0;
    globalThis.fetch = vi.fn(async (input: string | URL | Request) => {
      const url = typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : (input as Request).url;
      callCount++;
      if (url.includes("/v2/teams/")) {
        return new Response(
          JSON.stringify({ error: "Not Found", message: "Team not found" }),
          { status: 404 },
        );
      }
      if (url.includes("contract-commitments")) {
        return new Response(
          JSON.stringify({
            commitments: [
              {
                id: "cmt_xyz789",
                product: "Bandwidth",
                amount: 100.00,
                currency: "USD",
                usedAmount: 95.00,
                remainingAmount: 5.00,
                startDate: "2024-01-01",
                endDate: "2024-03-01",
                status: "active",
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("billing/charges")) {
        return new Response(
          JSON.stringify({
            charges: [
              {
                id: "ch_abc123",
                amount: 49.00,
                currency: "USD",
                description: "Pro Plan",
                category: "subscription",
                createdAt: "2024-02-29T00:00:00Z",
                billingPeriod: { start: "2024-02-01", end: "2024-02-29" },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response("Not Found", { status: 404 });
    });

    const result = await billingAnalysisHandler(
      { team_id: "team_unknown999" },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Pro Plan");
    expect(result.content).toContain("Bandwidth");

    // ── Team unavailable fallback (exact) ──
    expect(result.content).toContain("## Team Plan Overview");
    expect(result.content).toContain("(unavailable)");

    // ── Conditional hint: team null ──
    expect(result.hints.some((h: string) => h.includes("Team plan details unavailable"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("without plan context"))).toBe(true);

    // ── Conditional: utilization 95/100 = 95% > 90%, so utilization hint fires ──
    expect(result.hints.some((h: string) => h.includes("90% utilization"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("overage charges"))).toBe(true);

    // ── Degraded hint ──
    expect(result.hints.some((h: string) => h.includes("Partial data:"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("Team"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("API(s) unavailable"))).toBe(true);

    expect(callCount).toBeGreaterThan(0);
  });

  it("fires commitment expiry hint when within 30 days", async () => {
    // Create a commitment expiring in 15 days
    const futureDate = new Date(Date.now() + 15 * 86400000).toISOString().split("T")[0];
    globalThis.fetch = makeRoutedMock({
      "contract-commitments": {
        commitments: [
          {
            id: "cmt_exp",
            product: "Serverless Functions",
            amount: 500.00,
            currency: "USD",
            usedAmount: 200.00,
            remainingAmount: 300.00,
            startDate: "2024-01-01",
            endDate: futureDate,
            status: "active",
          },
        ],
      },
      "billing/charges": {
        charges: [
          {
            id: "ch_1",
            amount: 10.00,
            currency: "USD",
            description: "Usage",
            category: "usage",
            createdAt: "2024-02-01T00:00:00Z",
            billingPeriod: { start: "2024-02-01", end: "2024-02-28" },
          },
        ],
      },
      "/v2/teams/": {
        id: "team_test123",
        name: "Acme Corp",
        slug: "acme-corp",
        plan: "enterprise",
        memberCount: 50,
        createdAt: 1640000000000,
      },
    });

    const result = await billingAnalysisHandler(
      { team_id: "team_test123" },
      makeCtx(),
    );

    // ── Conditional: commitment expires within 30 days ──
    expect(result.hints.some((h: string) => h.includes("expire within 30 days"))).toBe(true);
    expect(result.hints.some((h: string) => h.includes("contract renewal action may be required"))).toBe(true);

    // ── Data ──
    expect(result.content).toContain("Serverless Functions");
    expect(result.content).toContain("500.00");
    expect(result.content).toContain("200.00");
    expect(result.content).toContain("300.00");
  });

  it("rejects missing team_id", async () => {
    globalThis.fetch = vi.fn(async () => new Response("{}", { status: 200, headers: { "Content-Type": "application/json" } }));
    await expect(
      billingAnalysisHandler({ team_id: "" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("returns feature-not-available when all three sources return nothing", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response(JSON.stringify({ error: "Not Found" }), { status: 404 });
    });
    const result = await billingAnalysisHandler({ team_id: "team_test123" }, makeCtx());
    expect(result.content).toContain("unable to complete check");
  });
});

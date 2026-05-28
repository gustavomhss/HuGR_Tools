import { describe, it, expect, vi, afterEach } from "vitest";
import { accountCapabilityAuditHandler } from "./handler.js";
import { StripeClient } from "../../stripe/client.js";
import type { ToolContext } from "../../server.js";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function mockApiResponse(data: unknown) {
  return vi.fn(async () => {
    return new Response(JSON.stringify(data), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  });
}

function makeCtx(): ToolContext {
  return { stripe: new StripeClient({ apiToken: "sk_test_token_for_unit_tests_only_1234567890" }) };
}

// ─── Tests ───────────────────────────────────────────────────────

describe("accountCapabilityAuditHandler", () => {
  it("returns compliance table with mixed capability statuses", async () => {
    const c1Response = {
      data: [
        {
          id: "acct_001",
          email: "compliant@example.com",
          business_type: "company",
          capabilities: { card_payments: "active", transfers: "active" },
          charges_enabled: true,
          payouts_enabled: true,
          requirements: { disabled_reason: null, currently_due: [], eventually_due: [] },
        },
        {
          id: "acct_002",
          email: "gap@example.com",
          business_type: "individual",
          capabilities: { card_payments: "inactive", transfers: "pending" },
          charges_enabled: false,
          payouts_enabled: true,
          requirements: {
            disabled_reason: "requirements.past_due",
            currently_due: ["individual.verification.document"],
            eventually_due: [],
          },
        },
        {
          id: "acct_003",
          email: "pending@example.com",
          business_type: "company",
          capabilities: { card_payments: "pending", transfers: "active" },
          charges_enabled: true,
          payouts_enabled: true,
          requirements: { disabled_reason: null, currently_due: [], eventually_due: ["company.tax_id"] },
        },
      ],
      has_more: false,
    };

    const c2Responses: Record<string, unknown> = {
      acct_002: {
        id: "acct_002",
        email: "gap@example.com",
        display_name: "Gap User",
        business_type: "individual",
        capabilities: { card_payments: "inactive", transfers: "pending" },
        charges_enabled: false,
        payouts_enabled: true,
        requirements: {
          disabled_reason: "requirements.past_due",
          currently_due: ["individual.verification.document"],
          eventually_due: [],
          past_due: ["individual.verification.document"],
          pending_verification: [],
        },
      },
      acct_003: {
        id: "acct_003",
        email: "pending@example.com",
        display_name: "Pending Corp",
        business_type: "company",
        capabilities: { card_payments: "pending", transfers: "active" },
        charges_enabled: true,
        payouts_enabled: true,
        requirements: {
          disabled_reason: null,
          currently_due: [],
          eventually_due: ["company.tax_id"],
          past_due: [],
          pending_verification: ["company.tax_id"],
        },
      },
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : (input as Request).url;
      for (const [id, data] of Object.entries(c2Responses)) {
        if (url.includes(`/${id}`)) {
          return new Response(JSON.stringify(data), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
      }
      return new Response(JSON.stringify(c1Response), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });

    const result = await accountCapabilityAuditHandler({}, makeCtx());

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("acct_002");
    expect(result.content).toContain("acct_003");
    expect(result.content).toContain("CRITICAL");
    expect(result.content).toContain("PENDING");
    expect(result.content).toContain("Auditing 3 connected accounts — 2 with capability gaps found");
    expect(result.content).toContain("Total Scanned: 3");
    expect(result.content).toContain("Total with Gaps: 2");
    expect(result.content).toContain("Critical: 1");
    expect(result.content).toContain("Compliant: 1");
    expect(result.content).toContain("Warning: 0");
    expect(result.content).toContain("Pending: 1");
    expect(result.content).not.toContain("acct_001");
    expect(Array.isArray(result.hints)).toBe(true);
    // ALL CSV headers
    expect(result.content).toContain("Account ID");
    expect(result.content).toContain("Email");
    expect(result.content).toContain("Business Type");
    expect(result.content).toContain("Severity");
    expect(result.content).toContain("Charges Enabled");
    expect(result.content).toContain("Payouts Enabled");
    expect(result.content).toContain("Disabled Reason");
    expect(result.content).toContain("Requirements Due");
    // Section headers
    expect(result.content).toContain("## Accounts with Capability Gaps");
    expect(result.content).toContain("## Compliance Summary");
    // Sort order: CRITICAL (acct_002) before PENDING (acct_003)
    const critIdx = result.content.indexOf("CRITICAL");
    const pendIdx = result.content.indexOf("PENDING");
    expect(critIdx).toBeLessThan(pendIdx);
    // Static hints
    expect(result.hints.some((h) => h.includes("Capability statuses:"))).toBe(true);
    expect(result.hints.some((h) => h.includes("charges_enabled reflects"))).toBe(true);
    expect(result.hints.some((h) => h.includes("past_due"))).toBe(true);
    // Conditional hint: criticalCount > 0 triggers critical hint
    expect(result.hints.some((h) => h.includes("CRITICAL with a disabled_reason"))).toBe(true);
    // Conditional hint: totalGaps !== 0 so all-compliant hint should NOT fire
    expect(result.hints.some((h) => h.includes("no compliance action required"))).toBe(false);
    // Conditional hint: isTruncated is false so pagination hint should NOT fire
    expect(result.hints.some((h) => h.includes("Scan was limited"))).toBe(false);
    // Data values
    expect(result.content).toContain("requirements.past_due");
    expect(result.content).toContain("individual.verification.document");
  });

  it("raises error when accounts LIST endpoint returns 500", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response("Internal Server Error", { status: 500 });
    });

    await expect(accountCapabilityAuditHandler({}, makeCtx())).rejects.toThrow();
  });

  it("returns all-compliant message when no accounts have capability gaps", async () => {
    const c1Response = {
      data: [
        {
          id: "acct_001",
          email: "a@example.com",
          business_type: "company",
          capabilities: { card_payments: "active", transfers: "active" },
          charges_enabled: true,
          payouts_enabled: true,
          requirements: { disabled_reason: null, currently_due: [], eventually_due: [] },
        },
        {
          id: "acct_002",
          email: "b@example.com",
          business_type: "company",
          capabilities: { card_payments: "active", transfers: "active" },
          charges_enabled: true,
          payouts_enabled: true,
          requirements: { disabled_reason: null, currently_due: [], eventually_due: [] },
        },
      ],
      has_more: false,
    };

    globalThis.fetch = mockApiResponse(c1Response);

    const result = await accountCapabilityAuditHandler({}, makeCtx());

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Auditing 2 connected accounts — 0 with capability gaps found");
    expect(result.content).toContain("Total Scanned: 2");
    expect(result.content).toContain("Total with Gaps: 0");
    expect(result.content).toContain("Critical: 0");
    expect(result.content).toContain("Warning: 0");
    expect(result.content).toContain("Pending: 0");
    expect(result.content).toContain("Compliant: 2");
    expect(result.content).toContain("No accounts with capability gaps detected.");
    expect(result.content).toContain("## Accounts with Capability Gaps");
    expect(result.content).toContain("## Compliance Summary");
    expect(Array.isArray(result.hints)).toBe(true);
    // All-compliant hint fires when totalGaps === 0
    expect(
      result.hints.some((h) =>
        h.includes("All 2 accounts have active capabilities — no compliance action required."),
      ),
    ).toBe(true);
    // CRITICAL hint should NOT fire when criticalCount === 0
    expect(result.hints.some((h) => h.includes("CRITICAL with a disabled_reason"))).toBe(false);
    // Static hints still present
    expect(result.hints.some((h) => h.includes("Capability statuses:"))).toBe(true);
    expect(result.hints.some((h) => h.includes("charges_enabled reflects"))).toBe(true);
    expect(result.hints.some((h) => h.includes("past_due"))).toBe(true);
  });

  it("degrades gracefully when GET_ONE calls fail for some gap accounts", async () => {
    const c1Response = {
      data: [
        {
          id: "acct_001",
          email: "gap1@example.com",
          business_type: "individual",
          capabilities: { card_payments: "inactive" },
          charges_enabled: false,
          payouts_enabled: true,
          requirements: {
            disabled_reason: "requirements.past_due",
            currently_due: ["individual.verification.document"],
            eventually_due: [],
          },
        },
        {
          id: "acct_002",
          email: "gap2@example.com",
          business_type: "company",
          capabilities: { card_payments: "pending" },
          charges_enabled: true,
          payouts_enabled: true,
          requirements: { disabled_reason: null, currently_due: [], eventually_due: ["company.tax_id"] },
        },
      ],
      has_more: false,
    };

    const acct002Detail = {
      id: "acct_002",
      email: "gap2@example.com",
      display_name: "Gap Corp",
      business_type: "company",
      capabilities: { card_payments: "pending", transfers: "active" },
      charges_enabled: true,
      payouts_enabled: true,
      requirements: {
        disabled_reason: null,
        currently_due: [],
        eventually_due: ["company.tax_id"],
        past_due: [],
        pending_verification: ["company.tax_id"],
      },
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : (input as Request).url;
      if (url.includes("/acct_001")) {
        return new Response("Internal Server Error", { status: 500 });
      }
      if (url.includes("/acct_002")) {
        return new Response(JSON.stringify(acct002Detail), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify(c1Response), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });

    const result = await accountCapabilityAuditHandler({}, makeCtx());

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("acct_001");
    expect(result.content).toContain("acct_002");
    expect(result.content).toContain("Total with Gaps: 2");
    expect(result.content).toContain("## Compliance Summary");
    expect(result.content).toContain("## Accounts with Capability Gaps");
    // Sort order: CRITICAL before PENDING even with degraded enrichment
    const critIdx = result.content.indexOf("CRITICAL");
    const pendIdx = result.content.indexOf("PENDING");
    expect(critIdx).toBeLessThan(pendIdx);
    expect(Array.isArray(result.hints)).toBe(true);
    // Static hints always present
    expect(result.hints.some((h) => h.includes("Capability statuses:"))).toBe(true);
    expect(result.hints.some((h) => h.includes("charges_enabled reflects"))).toBe(true);
    // Critical hint fires
    expect(result.hints.some((h) => h.includes("CRITICAL with a disabled_reason"))).toBe(true);
  });

  it("isTruncated triggers pagination hint", async () => {
    const c1Response = {
      data: [
        {
          id: "acct_001",
          email: "gap@example.com",
          business_type: "individual",
          capabilities: { card_payments: "inactive" },
          charges_enabled: false,
          payouts_enabled: true,
          requirements: {
            disabled_reason: "requirements.past_due",
            currently_due: ["individual.verification.document"],
            eventually_due: [],
          },
        },
      ],
      has_more: true,
    };

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : (input as Request).url;
      if (url.includes("/acct_001")) {
        return new Response("Internal Server Error", { status: 500 });
      }
      return new Response(JSON.stringify(c1Response), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });

    const result = await accountCapabilityAuditHandler({}, makeCtx());
    expect(result.hints.some((h) => h.includes("Scan was limited"))).toBe(true);
    expect(result.hints.some((h) => h.includes("pagination"))).toBe(true);
  });

  it("returns informational response when account list is empty", async () => {
    const c1Response = { data: [], has_more: false };
    globalThis.fetch = mockApiResponse(c1Response);
    const result = await accountCapabilityAuditHandler({}, makeCtx()) as { content: string; hints: string[] };
    expect(result.content).toContain("0 connected accounts");
    expect(result.content).toContain("no connected accounts found");
    expect(result.hints.some((h: string) => h.includes("Connect"))).toBe(true);
  });

  it("kills string literal mutants: compliance labels and static hints", async () => {
    const acctDetail = { id: "acct_001", email: "compliant@example.com", business_type: "company", capabilities: { card_payments: "active", transfers: "active" }, charges_enabled: true, payouts_enabled: true, requirements: { disabled_reason: null, currently_due: [], eventually_due: [], past_due: [] } };
    const acctList = { data: [acctDetail, { id: "acct_002", email: "blocked@example.com", business_type: "individual", capabilities: { card_payments: "inactive", transfers: "pending" }, charges_enabled: false, payouts_enabled: false, requirements: { disabled_reason: "requirements.past_due", currently_due: ["individual.verification.document"], eventually_due: [], past_due: ["individual.verification.document"] } }], has_more: false };
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const u = String(input);
      if (/\/v1\/accounts\/acct_/.test(u)) return new Response(JSON.stringify(acctDetail), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(acctList), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const r = await accountCapabilityAuditHandler({}, makeCtx());
    // Compliance labels
    expect(r.content).toContain("Charges Enabled");
    expect(r.content).toContain("Payouts Enabled");
    expect(r.content).toContain("Disabled Reason");
    expect(r.content).toContain("Requirements Due");
    // Section headers
    expect(r.content).toContain("## Compliance Summary");
    expect(r.content).toContain("## Accounts with Capability Gaps");
    // Static hints
    expect(r.hints.some((h: string) => h.includes("Capability statuses: 'active'"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("Requirements in 'past_due'"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("charges_enabled reflects whether"))).toBe(true);
  });

  it("kills all surviving mutants: string literals, conditionals, operators", async () => {
    // Account with WARNING severity (currentlyDue non-empty, no disabledReason)
    const warningAcct = {
      id: "acct_warn",
      email: "warn@example.com",
      business_type: "company",
      capabilities: { card_payments: "inactive" },
      charges_enabled: true,
      payouts_enabled: false,
      requirements: { disabled_reason: null, currently_due: ["company.name"], eventually_due: [] },
    };
    // Account with INFO severity (no issues but payouts disabled)
    const infoAcct = {
      id: "acct_info",
      email: "info@example.com",
      business_type: "individual",
      capabilities: { card_payments: "active" },
      charges_enabled: true,
      payouts_enabled: false,
      requirements: { disabled_reason: null, currently_due: [], eventually_due: [] },
    };
    const c1 = { data: [warningAcct, infoAcct], has_more: false };
    const warnDetail = { ...warningAcct, requirements: { ...warningAcct.requirements, past_due: ["company.name"], pending_verification: [] } };
    const infoDetail = { ...infoAcct, requirements: { disabled_reason: null, currently_due: [], eventually_due: [], past_due: [], pending_verification: [] } };
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const u = String(input);
      if (u.includes("/acct_warn")) return new Response(JSON.stringify(warnDetail), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/acct_info")) return new Response(JSON.stringify(infoDetail), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(c1), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const r = await accountCapabilityAuditHandler({}, makeCtx());
    // String literal kills — every label must not be empty
    expect(r.content).not.toContain("Stryker was here");
    expect(r.content).toContain("Account ID");
    expect(r.content).toContain("Email");
    expect(r.content).toContain("Business Type");
    expect(r.content).toContain("Severity");
    expect(r.content).toContain("Charges Enabled");
    expect(r.content).toContain("Payouts Enabled");
    expect(r.content).toContain("Disabled Reason");
    expect(r.content).toContain("Requirements Due");
    expect(r.content).toContain("## Accounts with Capability Gaps");
    expect(r.content).toContain("## Compliance Summary");
    expect(r.content).toContain("Total Scanned:");
    expect(r.content).toContain("Total with Gaps:");
    expect(r.content).toContain("Critical:");
    expect(r.content).toContain("Warning:");
    expect(r.content).toContain("Pending:");
    expect(r.content).toContain("Compliant:");
    // WARNING severity: triggered by currentlyDue > 0 with no disabledReason
    expect(r.content).toContain("WARNING");
    expect(r.content).toContain("Warning: 1");
    // Sort: WARNING before INFO
    const warnIdx = r.content.indexOf("WARNING");
    const infoIdx = r.content.indexOf("INFO");
    if (infoIdx >= 0) expect(warnIdx).toBeLessThan(infoIdx);
    // deriveSeverity: pastDue branch
    expect(r.content).toContain("company.name");
    // enriched flag tested
    expect(r.content).toContain("acct_warn");
    expect(r.content).toContain("acct_info");
    // Static hints (full text kills)
    expect(r.hints.some((h: string) => h.includes("Capability statuses:"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("'active' = fully enabled"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("'inactive' = not enabled"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("'pending' = under review by Stripe"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("'restricted' = limited"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("charges_enabled reflects whether the account can process new charges"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("payouts_enabled reflects whether funds can be paid out"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("Requirements in 'past_due' have an associated deadline"))).toBe(true);
    // Verify CRITICAL hint does NOT fire (criticalCount === 0)
    expect(r.hints.some((h: string) => h.includes("CRITICAL with a disabled_reason"))).toBe(false);
    // Verify compliant hint does NOT fire (totalGaps > 0)
    expect(r.hints.some((h: string) => h.includes("no compliance action required"))).toBe(false);
  });

  it("created_after param is forwarded to API query", async () => {
    const c1 = { data: [{ id: "acct_ts", email: "ts@example.com", business_type: "company", capabilities: { card_payments: "active", transfers: "active" }, charges_enabled: true, payouts_enabled: true, requirements: { disabled_reason: null, currently_due: [], eventually_due: [] } }], has_more: false };
    let capturedUrl = "";
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const u = String(input);
      if (!capturedUrl) capturedUrl = u;
      return new Response(JSON.stringify(c1), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    await accountCapabilityAuditHandler({ created_after: 1700000000, limit: 50 }, makeCtx());
    expect(capturedUrl).toContain("created");
    expect(capturedUrl).toContain("1700000000");
    expect(capturedUrl).toContain("50");
  });

  it("handles account with only pendingVerification (PENDING severity)", async () => {
    const pendAcct = {
      id: "acct_pend",
      email: "pend@example.com",
      business_type: "individual",
      capabilities: { card_payments: "pending" },
      charges_enabled: true,
      payouts_enabled: true,
      requirements: { disabled_reason: null, currently_due: [], eventually_due: [] },
    };
    const c1 = { data: [pendAcct], has_more: false };
    const pendDetail = { ...pendAcct, requirements: { disabled_reason: null, currently_due: [], eventually_due: [], past_due: [], pending_verification: ["identity_document"] } };
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const u = String(input);
      if (u.includes("/acct_pend")) return new Response(JSON.stringify(pendDetail), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(c1), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const r = await accountCapabilityAuditHandler({}, makeCtx());
    expect(r.content).toContain("PENDING");
    expect(r.content).toContain("Pending: 1");
    expect(r.content).toContain("None");
  });

  it("formatGapTable returns None for empty allDue", async () => {
    const acct = {
      id: "acct_nodue",
      email: "nodue@example.com",
      business_type: "individual",
      capabilities: { card_payments: "pending" },
      charges_enabled: true,
      payouts_enabled: false,
      requirements: { disabled_reason: null, currently_due: [], eventually_due: [] },
    };
    const c1 = { data: [acct], has_more: false };
    const detail = { ...acct, requirements: { disabled_reason: null, currently_due: [], eventually_due: [], past_due: [], pending_verification: [] } };
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const u = String(input);
      if (u.includes("/acct_nodue")) return new Response(JSON.stringify(detail), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(c1), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const r = await accountCapabilityAuditHandler({}, makeCtx());
    expect(r.content).toContain("None");
    expect(r.content).toContain("Auditing 1 connected accounts");
  });

  it("kills ConditionalExpression and EqualityOperator mutants: deriveSeverity branches", async () => {
    // Account with pastDue > 0 but currentlyDue empty, no disabledReason → should be WARNING (pastDue branch)
    const pastDueOnlyAcct = {
      id: "acct_pd",
      email: "pastdue@example.com",
      business_type: "individual",
      capabilities: { card_payments: "inactive" },
      charges_enabled: false,
      payouts_enabled: true,
      requirements: { disabled_reason: null, currently_due: [], eventually_due: [] },
    };
    const c1 = { data: [pastDueOnlyAcct], has_more: false };
    const pdDetail = { ...pastDueOnlyAcct, requirements: { disabled_reason: null, currently_due: [], eventually_due: [], past_due: ["bank_account"], pending_verification: [] } };
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const u = String(input);
      if (u.includes("/acct_pd")) return new Response(JSON.stringify(pdDetail), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(c1), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const r = await accountCapabilityAuditHandler({}, makeCtx());
    expect(r.content).not.toContain("Stryker was here");
    // pastDue branch: currentlyDue.length === 0 but pastDue.length > 0 → WARNING
    expect(r.content).toContain("WARNING");
    expect(r.content).toContain("Warning: 1");
    expect(r.content).toContain("Critical: 0");
    expect(r.content).toContain("Pending: 0");
    // Verify pastDue requirement value
    expect(r.content).toContain("bank_account");
    // Verify severity sort: if only WARNING, it should be first
    expect(r.content).toContain("acct_pd");
    // Context line dynamic values
    expect(r.content).toContain("Auditing 1 connected accounts — 1 with capability gaps found");
    expect(r.content).toContain("Total Scanned: 1");
    expect(r.content).toContain("Total with Gaps: 1");
    expect(r.content).toContain("Compliant: 0");
  });

  it("kills LogicalOperator mutant: limit ?? 100 fallback", async () => {
    const c1 = { data: [{ id: "acct_lim", email: "lim@example.com", business_type: "company", capabilities: { card_payments: "active", transfers: "active" }, charges_enabled: true, payouts_enabled: true, requirements: { disabled_reason: null, currently_due: [], eventually_due: [] } }], has_more: true };
    let capturedUrl = "";
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const u = String(input);
      if (!capturedUrl) capturedUrl = u;
      return new Response(JSON.stringify(c1), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    // No limit param → should default to 100
    const r = await accountCapabilityAuditHandler({}, makeCtx());
    expect(capturedUrl).toContain("limit=100");
    expect(r.content).not.toContain("Stryker was here");
    expect(r.hints.some((h: string) => h.includes("Scan was limited to 100 accounts"))).toBe(true);
  });

  it("kills ArrowFunction and MethodExpression mutants: sort by severity", async () => {
    // 3 accounts: INFO, CRITICAL, WARNING → should sort to CRITICAL, WARNING, INFO
    const acctCrit = { id: "acct_c", email: "c@x.com", business_type: "individual", capabilities: { card_payments: "inactive" }, charges_enabled: false, payouts_enabled: false, requirements: { disabled_reason: "requirements.past_due", currently_due: ["id_doc"], eventually_due: [] } };
    const acctWarn = { id: "acct_w", email: "w@x.com", business_type: "company", capabilities: { card_payments: "inactive" }, charges_enabled: true, payouts_enabled: false, requirements: { disabled_reason: null, currently_due: ["name"], eventually_due: [] } };
    const acctInfo = { id: "acct_i", email: "i@x.com", business_type: "individual", capabilities: { card_payments: "pending" }, charges_enabled: true, payouts_enabled: false, requirements: { disabled_reason: null, currently_due: [], eventually_due: [] } };
    const c1 = { data: [acctInfo, acctCrit, acctWarn], has_more: false };
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const u = String(input);
      if (u.includes("/acct_c")) return new Response(JSON.stringify({ ...acctCrit, requirements: { ...acctCrit.requirements, past_due: ["id_doc"], pending_verification: [] } }), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/acct_w")) return new Response(JSON.stringify({ ...acctWarn, requirements: { ...acctWarn.requirements, past_due: [], pending_verification: [] } }), { status: 200, headers: { "Content-Type": "application/json" } });
      if (u.includes("/acct_i")) return new Response(JSON.stringify({ ...acctInfo, requirements: { disabled_reason: null, currently_due: [], eventually_due: [], past_due: [], pending_verification: [] } }), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response(JSON.stringify(c1), { status: 200, headers: { "Content-Type": "application/json" } });
    });
    const r = await accountCapabilityAuditHandler({}, makeCtx());
    expect(r.content).not.toContain("Stryker was here");
    // Sort: CRITICAL before WARNING before INFO
    const critIdx = r.content.indexOf("CRITICAL");
    const warnIdx = r.content.indexOf("WARNING");
    const infoIdx = r.content.indexOf("INFO");
    expect(critIdx).toBeLessThan(warnIdx);
    expect(warnIdx).toBeLessThan(infoIdx);
    expect(r.content).toContain("Critical: 1");
    expect(r.content).toContain("Warning: 1");
    // allDue dedup: both currently_due and past_due for the same requirement
    expect(r.content).toContain("id_doc");
  });

});

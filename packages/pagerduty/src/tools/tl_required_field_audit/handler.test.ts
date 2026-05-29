import { describe, it, expect, vi, afterEach } from "vitest";
import { requiredFieldAuditHandler } from "./handler.js";
import { PagerDutyClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/pagerduty-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function makeCtx(): ToolContext {
  return { provider: new PagerDutyClient({ apiToken: "pdtest_token_for_unit_tests" }) };
}

function jsonResponse(data: unknown): Response {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

function errorResponse(status: number): Response {
  return new Response("Error", { status });
}

// ─── Tests ───────────────────────────────────────────────────────

describe("requiredFieldAuditHandler", () => {
  it("returns team-attributed violations when required fields are missing", async () => {
    const c1Data = {
      custom_fields: [
        {
          id: "CF01",
          display_name: "Runbook URL",
          data_type: "string",
          field_type: "single_value",
          required: true,
          default_value: null,
        },
        {
          id: "CF02",
          display_name: "Tier",
          data_type: "string",
          field_type: "single_value",
          required: false,
          default_value: null,
        },
      ],
    };
    const c2Data = {
      services: [
        { id: "SVC01", name: "auth-service", status: "active", teams: [{ id: "T01" }] },
        { id: "SVC02", name: "payments-service", status: "active", teams: [{ id: "T02" }] },
      ],
      more: false,
      total: 2,
    };
    const c3Data = {
      teams: [
        { id: "T01", name: "Platform Team" },
        { id: "T02", name: "Payments Team" },
      ],
      more: false,
      total: 2,
    };
    const c4SVC01 = {
      custom_fields: [{ id: "CF01", display_name: "Runbook URL", value: null }],
    };
    const c4SVC02 = {
      custom_fields: [
        { id: "CF01", display_name: "Runbook URL", value: "https://runbook.example.com/payments" },
      ],
    };

    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("custom_fields/values")) {
        return jsonResponse(u.includes("SVC01") ? c4SVC01 : c4SVC02);
      }
      if (u.includes("services/custom_fields")) {
        return jsonResponse(c1Data);
      }
      if (u.includes("/teams")) {
        return jsonResponse(c3Data);
      }
      return jsonResponse(c2Data);
    });

    const result = await requiredFieldAuditHandler({}, makeCtx());

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("auth-service");
    expect(result.content).toContain("Platform Team");
    expect(result.content).toContain("Runbook URL");
    expect(result.content).toContain("Audited 2 services");
    expect(result.content).not.toContain("Tier");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("violation(s) detected"))).toBe(true);
  });

  it("returns empty violations when all services are compliant", async () => {
    const c1Data = {
      custom_fields: [
        {
          id: "CF01",
          display_name: "Runbook URL",
          data_type: "string",
          field_type: "single_value",
          required: true,
          default_value: null,
        },
      ],
    };
    const c2Data = {
      services: [
        { id: "SVC01", name: "auth-service", status: "active", teams: [{ id: "T01" }] },
      ],
      more: false,
      total: 1,
    };
    const c3Data = {
      teams: [{ id: "T01", name: "Platform Team" }],
      more: false,
      total: 1,
    };
    const c4SVC01 = {
      custom_fields: [
        { id: "CF01", display_name: "Runbook URL", value: "https://runbook.example.com/auth" },
      ],
    };

    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("custom_fields/values")) {
        return jsonResponse(c4SVC01);
      }
      if (u.includes("services/custom_fields")) {
        return jsonResponse(c1Data);
      }
      if (u.includes("/teams")) {
        return jsonResponse(c3Data);
      }
      return jsonResponse(c2Data);
    });

    const result = await requiredFieldAuditHandler({}, makeCtx());

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Violations Found: 0");
    expect(result.content).toContain("Audited 1 services");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("No required field violations found"))).toBe(true);
  });

  it("raises error when ServiceCustomField LIST returns 500", async () => {
    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("services/custom_fields")) {
        return errorResponse(500);
      }
      if (u.includes("/teams")) {
        return jsonResponse({ teams: [{ id: "T01", name: "Platform Team" }], more: false, total: 1 });
      }
      return jsonResponse({
        services: [
          { id: "SVC01", name: "auth-service", status: "active", teams: [{ id: "T01" }] },
        ],
        more: false,
        total: 1,
      });
    });

    await expect(
      requiredFieldAuditHandler({}, makeCtx()),
    ).rejects.toThrow();
  });

  it("degrades gracefully when Teams LIST is unavailable", async () => {
    const c1Data = {
      custom_fields: [
        {
          id: "CF01",
          display_name: "Runbook URL",
          data_type: "string",
          field_type: "single_value",
          required: true,
          default_value: null,
        },
      ],
    };
    const c2Data = {
      services: [
        { id: "SVC01", name: "auth-service", status: "active", teams: [{ id: "T01" }] },
      ],
      more: false,
      total: 1,
    };
    const c4SVC01 = {
      custom_fields: [{ id: "CF01", display_name: "Runbook URL", value: null }],
    };

    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("custom_fields/values")) {
        return jsonResponse(c4SVC01);
      }
      if (u.includes("services/custom_fields")) {
        return jsonResponse(c1Data);
      }
      if (u.includes("/teams")) {
        return errorResponse(500);
      }
      return jsonResponse(c2Data);
    });

    const result = await requiredFieldAuditHandler({}, makeCtx());

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("SVC01");
    expect(result.content).toContain("T01");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("unavailable"))).toBe(true);
    expect(
      result.hints.some((h) => h.includes("Team names could not be resolved")),
    ).toBe(true);
  });

  it("returns empty audit when no services exist in the account", async () => {
    const c1Data = {
      custom_fields: [
        {
          id: "CF01",
          display_name: "Runbook URL",
          data_type: "string",
          field_type: "single_value",
          required: true,
          default_value: null,
        },
      ],
    };

    globalThis.fetch = vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes("custom_fields/values")) {
        return jsonResponse({ custom_fields: [] });
      }
      if (u.includes("services/custom_fields")) {
        return jsonResponse(c1Data);
      }
      if (u.includes("/teams")) {
        return jsonResponse({ teams: [], more: false, total: 0 });
      }
      return jsonResponse({ services: [], more: false, total: 0 });
    });

    const result = await requiredFieldAuditHandler({}, makeCtx());

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Audited 0 services");
    expect(result.content).toContain("Violations Found: 0");
    expect(Array.isArray(result.hints)).toBe(true);
  });
});

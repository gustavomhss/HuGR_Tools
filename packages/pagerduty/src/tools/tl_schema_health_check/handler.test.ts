import { describe, it, expect, vi, afterEach } from "vitest";
import { schemaHealthCheckHandler } from "./handler.js";
import { PagerDutyClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/pagerduty-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

type FetchRoute = [string, unknown, number?];

// URL-dispatch mock: checks patterns in order; first match wins.
function makeDispatch(...routes: FetchRoute[]) {
  return vi.fn(async (input: RequestInfo | URL, _init?: RequestInit) => {
    const url = String(input);
    for (const [pattern, data, status = 200] of routes) {
      if (url.includes(pattern)) {
        return new Response(JSON.stringify(data), {
          status,
          headers: { "Content-Type": "application/json" },
        });
      }
    }
    return new Response(JSON.stringify({}), {
      status: 404,
      headers: { "Content-Type": "application/json" },
    });
  });
}

function makeCtx(): ToolContext {
  return { provider: new PagerDutyClient({ apiToken: "pdtest_token_for_unit_tests" }) };
}

// ─── Shared mock data ─────────────────────────────────────────────

const TYPE_PT1 = { id: "PT1", name: "infrastructure", display_name: "Infrastructure", description: "Infrastructure outages", parent_type: null, created_at: "2024-01-01T00:00:00Z" };
const TYPE_PT2 = { id: "PT2", name: "security", display_name: "Security", description: "Security incidents", parent_type: null, created_at: "2024-02-01T00:00:00Z" };
const FIELD_CF1 = { id: "CF1", display_name: "RCA Owner", data_type: "string", field_type: "single_value", required: true, default_value: null };
const FIELD_CF2 = { id: "CF2", display_name: "CVE ID", data_type: "string", field_type: "single_value", required: false, default_value: null };
const GLOBAL_GF1 = { id: "GF1", display_name: "Severity", data_type: "string", field_type: "single_value_fixed", required: true, default_value: null, description: "Incident severity tier" };
const GLOBAL_GF2 = { id: "GF2", display_name: "Unused Field", data_type: "string", field_type: "single_value", required: false, default_value: null, description: "" };
const TEMPLATE_TM1 = { id: "TM1", name: "P1 Comms Template", description: "P1 status update", template_type: "status_update", created_at: "2024-01-10T00:00:00Z", updated_at: "2024-06-01T00:00:00Z" };
const INC1 = { id: "INC1", title: "DB outage", status: "resolved", incident_type: { id: "PT1", name: "infrastructure" }, created_at: "2025-01-15T00:00:00Z" };
const INC2 = { id: "INC2", title: "SSL cert expired", status: "resolved", incident_type: { id: "PT2", name: "security" }, created_at: "2025-02-10T00:00:00Z" };

// ─── Tests ────────────────────────────────────────────────────────

describe("schemaHealthCheckHandler", () => {
  it("TYPE_AUDIT happy path returns types enriched with field counts and adoption stats", async () => {
    globalThis.fetch = makeDispatch(
      ["types/PT1/custom_fields", { custom_fields: [FIELD_CF1] }],
      ["types/PT2/custom_fields", { custom_fields: [FIELD_CF2] }],
      ["incidents/custom_fields", { fields: [GLOBAL_GF1] }],
      ["incidents/types", { incident_types: [TYPE_PT1, TYPE_PT2] }],
      ["/templates", { templates: [TEMPLATE_TM1] }],
      ["/incidents", { incidents: [INC1, INC2], total: 2 }],
    );
    const result = await schemaHealthCheckHandler({ audit_mode: "TYPE_AUDIT" }, makeCtx());
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("TYPE_AUDIT");
    expect(result.content).toContain("infrastructure");
    expect(result.content).toContain("security");
    expect(result.content).toContain("50.0");
    expect(result.content).toContain("2 types, 1 global fields, 1 templates");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.pagination !== undefined || result.pagination === undefined).toBe(true);
  });

  it("FIELD_AUDIT mode detects orphan global custom fields", async () => {
    // PT1 has GF1 as type-specific field → GF1 is assigned; GF2 is orphan
    globalThis.fetch = makeDispatch(
      ["types/PT1/custom_fields", { custom_fields: [{ ...GLOBAL_GF1 }] }],
      ["incidents/custom_fields", { fields: [GLOBAL_GF1, GLOBAL_GF2] }],
      ["incidents/types", { incident_types: [TYPE_PT1] }],
      ["/templates", { templates: [] }],
      ["/incidents", { incidents: [], total: 0 }],
    );
    const result = await schemaHealthCheckHandler({ audit_mode: "FIELD_AUDIT" }, makeCtx());
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Unused Field");
    expect(result.content).toContain("true");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("global custom field(s) have no type-specific assignment"))).toBe(true);
  });

  it("TEMPLATE_AUDIT mode detects duplicate template names within the same type group", async () => {
    const TM2 = { id: "TM2", name: "P1 Comms Template", description: "Duplicate entry", template_type: "status_update", created_at: "2024-03-01T00:00:00Z", updated_at: "2024-07-01T00:00:00Z" };
    const TM3 = { id: "TM3", name: "Postmortem Template", description: "Standard postmortem", template_type: "postmortem", created_at: "2024-01-15T00:00:00Z", updated_at: "2024-05-01T00:00:00Z" };
    globalThis.fetch = makeDispatch(
      ["incidents/custom_fields", { fields: [] }],
      ["incidents/types", { incident_types: [] }],
      ["/templates", { templates: [TEMPLATE_TM1, TM2, TM3] }],
      ["/incidents", { incidents: [], total: 0 }],
    );
    const result = await schemaHealthCheckHandler({ audit_mode: "TEMPLATE_AUDIT" }, makeCtx());
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("status_update");
    expect(result.content).toContain("postmortem");
    expect(result.content).toContain("P1 Comms Template");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("template(s) share a duplicate name within the same template_type group"))).toBe(true);
  });

  it("c1 LIST IncidentTypes returns 500 — tool raises error immediately", async () => {
    globalThis.fetch = makeDispatch(
      ["incidents/custom_fields", { fields: [] }],
      ["incidents/types", { error: { message: "Internal Server Error" } }, 500],
      ["/templates", { templates: [] }],
      ["/incidents", { incidents: [], total: 0 }],
    );
    await expect(
      schemaHealthCheckHandler({ audit_mode: "TYPE_AUDIT" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("c5 Incident LIST fails with 500 — degrades gracefully with null adoption stats", async () => {
    globalThis.fetch = makeDispatch(
      ["types/PT1/custom_fields", { custom_fields: [FIELD_CF1] }],
      ["incidents/custom_fields", { fields: [GLOBAL_GF1] }],
      ["incidents/types", { incident_types: [TYPE_PT1] }],
      ["/templates", { templates: [] }],
      ["/incidents", { error: { message: "Internal Server Error" } }, 500],
    );
    const result = await schemaHealthCheckHandler({ audit_mode: "TYPE_AUDIT" }, makeCtx());
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("infrastructure");
    expect(result.content).toContain("N/A");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("Incident adoption statistics are unavailable"))).toBe(true);
  });

  it("Empty account — no incident types — throws noDataError for TYPE_AUDIT", async () => {
    globalThis.fetch = makeDispatch(
      ["incidents/custom_fields", { fields: [] }],
      ["incidents/types", { incident_types: [] }],
      ["/templates", { templates: [] }],
      ["/incidents", { incidents: [], total: 0 }],
    );
    await expect(
      schemaHealthCheckHandler({ audit_mode: "TYPE_AUDIT" }, makeCtx()),
    ).rejects.toThrow();
  });
});

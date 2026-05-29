import { describe, it, expect, vi, afterEach } from "vitest";
import { customFieldSchemaCheckHandler } from "./handler.js";
import { PagerDutyClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/pagerduty-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function makeCtx(): ToolContext {
  return { provider: new PagerDutyClient({ apiToken: "pdtest_token_for_unit_tests" }) };
}

function mockByUrl(responses: {
  customFieldValues?: unknown;
  customFields?: unknown;
  customFieldsStatus?: number;
  services?: unknown;
  servicesStatus?: number;
}) {
  return vi.fn(async (url: string | Request) => {
    const urlStr = typeof url === "string" ? url : (url as Request).url;
    if (urlStr.includes("/custom_fields/values")) {
      return new Response(
        JSON.stringify(responses.customFieldValues ?? { custom_fields: [] }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }
    if (urlStr.includes("/custom_fields")) {
      const status = responses.customFieldsStatus ?? 200;
      return new Response(JSON.stringify(responses.customFields), {
        status,
        headers: { "Content-Type": "application/json" },
      });
    }
    if (urlStr.includes("/services")) {
      const status = responses.servicesStatus ?? 200;
      return new Response(JSON.stringify(responses.services ?? { services: [] }), {
        status,
        headers: { "Content-Type": "application/json" },
      });
    }
    return new Response("Not Found", { status: 404 });
  });
}

describe("customFieldSchemaCheckHandler", () => {
  it("returns conflict candidates and full schema when duplicate field name exists", async () => {
    globalThis.fetch = mockByUrl({
      customFields: {
        custom_fields: [
          {
            id: "CF001",
            display_name: "Environment",
            data_type: "string",
            field_type: "single_value",
            default_value: "production",
            required: true,
          },
          {
            id: "CF002",
            display_name: "Tier",
            data_type: "single_select",
            field_type: "single_value",
            default_value: null,
            required: false,
          },
        ],
      },
      services: {
        services: [
          { id: "SVC1", name: "auth-service", status: "active", team: { id: "T1", summary: "Platform SRE" } },
        ],
      },
      customFieldValues: {
        custom_fields: [
          { field: { id: "CF001", display_name: "Environment", data_type: "string" }, value: "production" },
        ],
      },
    });

    const result = await customFieldSchemaCheckHandler(
      { field_name: "Environment", service_id: "SVC1", data_type: "string", team_id: null },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Conflict Check Result");
    expect(result.content).toContain("name_exact_match");
    expect(result.content).toContain("Existing Field Schema");
    expect(result.content).toContain("Environment");
    expect(result.content).toContain("Tier");
    expect(result.content).toContain("Target Service Field Visibility");
    expect(result.content).toContain("production");
    expect(result.content).toContain("1 naming conflict(s) detected");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("already exist"))).toBe(true);
  });

  it("returns empty conflicts and clean schema when field name is unique", async () => {
    globalThis.fetch = mockByUrl({
      customFields: {
        custom_fields: [
          {
            id: "CF001",
            display_name: "Environment",
            data_type: "string",
            field_type: "single_value",
            default_value: "production",
            required: true,
          },
        ],
      },
      services: {
        services: [
          { id: "SVC1", name: "payment-service", status: "active", team: { id: "T2", summary: "Payments" } },
        ],
      },
    });

    const result = await customFieldSchemaCheckHandler(
      { field_name: "Cost Center", service_id: null, data_type: "string", team_id: null },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("0 naming conflict(s) detected");
    expect(result.content).toContain("Existing Field Schema");
    expect(result.content).toContain("Environment");
    expect(result.content).not.toContain("Target Service Field Visibility");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("Cost Center") && h.includes("available"))).toBe(true);
  });

  it("raises error when c1 returns 403 Forbidden", async () => {
    globalThis.fetch = mockByUrl({
      customFields: { error: { message: "Forbidden" } },
      customFieldsStatus: 403,
      services: { services: [] },
    });

    await expect(
      customFieldSchemaCheckHandler(
        { field_name: "DataClassification", service_id: null, data_type: null, team_id: null },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("degrades gracefully when c2 returns 500 and still returns schema from c1", async () => {
    globalThis.fetch = mockByUrl({
      customFields: {
        custom_fields: [
          {
            id: "CF001",
            display_name: "Environment",
            data_type: "string",
            field_type: "single_value",
            default_value: null,
            required: false,
          },
          {
            id: "CF002",
            display_name: "Owner Team",
            data_type: "string",
            field_type: "single_value",
            default_value: null,
            required: true,
          },
        ],
      },
      services: { error: { message: "Internal Server Error" } },
      servicesStatus: 500,
      customFieldValues: { custom_fields: [] },
    });

    const result = await customFieldSchemaCheckHandler(
      { field_name: "SLA Tier", service_id: "SVC99", data_type: "single_select", team_id: null },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Existing Field Schema");
    expect(result.content).toContain("Environment");
    expect(result.content).toContain("Owner Team");
    expect(result.content).toContain("0 naming conflict(s) detected");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("unavailable"))).toBe(true);
  });

  it("handles empty custom field catalog on fresh account without throwing", async () => {
    globalThis.fetch = mockByUrl({
      customFields: { custom_fields: [] },
      services: { services: [] },
    });

    const result = await customFieldSchemaCheckHandler(
      { field_name: "FirstField", service_id: null, data_type: "string", team_id: null },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("0 existing fields");
    expect(result.content).toContain("0 naming conflict(s) detected");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("FirstField") && h.includes("available"))).toBe(true);
  });

  it("detects type mismatch conflict when data_type differs from existing field", async () => {
    globalThis.fetch = mockByUrl({
      customFields: {
        custom_fields: [
          {
            id: "CF010",
            display_name: "Priority",
            data_type: "single_select",
            field_type: "single_value",
            default_value: null,
            required: false,
          },
        ],
      },
      services: { services: [] },
    });

    const result = await customFieldSchemaCheckHandler(
      { field_name: "Priority", service_id: null, data_type: "string", team_id: null },
      makeCtx(),
    );

    expect(result.content).toContain("name_match_type_mismatch");
    expect(result.hints.some((h) => h.includes("already exist"))).toBe(true);
  });

  it("throws ToolExecutionError when c1 returns 500", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response("Internal Server Error", { status: 500 });
    });

    await expect(
      customFieldSchemaCheckHandler(
        { field_name: "Env", service_id: null, data_type: null, team_id: null },
        makeCtx(),
      ),
    ).rejects.toBeInstanceOf(ToolExecutionError);
  });
});

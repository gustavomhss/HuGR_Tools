import { describe, it, expect, vi, afterEach } from "vitest";
import { incidentContextHandler } from "./handler.js";
import { PagerDutyClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/pagerduty-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

// ─── Mock helpers ─────────────────────────────────────────────────

function ok(data: unknown): Response {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

function err(status: number): Response {
  return new Response(JSON.stringify({ error: { message: "Error", code: status } }), { status });
}

interface EndpointMocks {
  incident?: unknown;
  incidentStatus?: number;
  service?: unknown;
  serviceStatus?: number;
  changeEvents?: unknown;
  logEntries?: unknown;
  customFields?: unknown;
  templates?: unknown;
}

function mockPDEndpoints(mocks: EndpointMocks) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes("/custom_fields/values"))
      return ok(mocks.customFields ?? { custom_fields: [] });
    if (url.includes("/related_change_events"))
      return ok(mocks.changeEvents ?? { change_events: [] });
    if (url.includes("/log_entries"))
      return ok(mocks.logEntries ?? { log_entries: [] });
    if (url.includes("/templates"))
      return ok(mocks.templates ?? { templates: [] });
    if (url.includes("/services/"))
      return mocks.serviceStatus ? err(mocks.serviceStatus) : ok(mocks.service ?? { service: {} });
    return mocks.incidentStatus ? err(mocks.incidentStatus) : ok(mocks.incident ?? { incident: {} });
  });
}

function makeCtx(): ToolContext {
  return { provider: new PagerDutyClient({ apiToken: "pdtest_token_for_unit_tests" }) };
}

// ─── Fixtures ─────────────────────────────────────────────────────

const INCIDENT_P1A2B3C = {
  id: "P1A2B3C",
  title: "High error rate on payment-service",
  status: "triggered",
  urgency: "high",
  incident_number: 42,
  created_at: "2026-03-18T10:00:00Z",
  last_status_change_at: "2026-03-18T10:00:00Z",
  service: { id: "SVC001", name: "payment-service", type: "service" },
  escalation_policy: { id: "EP001", name: "Payments On-Call" },
  assigned_to: [{ at: "2026-03-18T10:00:00Z", assignee: { id: "U001", name: "Alice" } }],
  teams: [{ id: "T001", name: "Payments Team" }],
  priority: { id: "PR001", name: "P1" },
  acknowledgements: [],
};

const SERVICE_SVC001 = {
  id: "SVC001",
  name: "payment-service",
  status: "critical",
  description: "Handles all payment processing flows",
  escalation_policy: { id: "EP001", name: "Payments On-Call" },
  teams: [{ id: "T001", name: "Payments Team" }],
};

const CHANGE_EVENTS_2 = [
  {
    id: "CE001",
    summary: "Deploy payment-service v2.3.1",
    type: "deployment",
    source: "Jenkins",
    timestamp: "2026-03-18T09:45:00Z",
    integration: [{ service: { id: "SVC001", name: "payment-service" } }],
  },
  {
    id: "CE002",
    summary: "Config change: increased timeout to 30s",
    type: "configuration",
    source: "Terraform",
    timestamp: "2026-03-18T09:30:00Z",
    integration: [{ service: { id: "SVC001", name: "payment-service" } }],
  },
];

const CUSTOM_FIELDS_3 = [
  { id: "CF001", name: "environment", display_name: "Environment", value: "production", datatype: "string" },
  { id: "CF002", name: "affected_customers", display_name: "Affected Customers", value: "5000", datatype: "string" },
  { id: "CF003", name: "runbook_url", display_name: "Runbook URL", value: "https://wiki.example.com/payments-runbook", datatype: "string" },
];

// ─── Tests ────────────────────────────────────────────────────────

describe("incidentContextHandler", () => {
  it("returns full triage context for a valid incident with all enrichment data", async () => {
    globalThis.fetch = mockPDEndpoints({
      incident: { incident: INCIDENT_P1A2B3C },
      service: { service: SERVICE_SVC001 },
      changeEvents: { change_events: CHANGE_EVENTS_2 },
      logEntries: {
        log_entries: [
          { id: "LE001", type: "notify_log_entry", summary: "Notified Alice via email", created_at: "2026-03-18T10:00:05Z", agent: { id: "SYS", name: "PagerDuty" }, channel: { type: "email", summary: "Notification sent" } },
          { id: "LE002", type: "escalate_log_entry", summary: "Escalated to Payments On-Call", created_at: "2026-03-18T10:00:10Z", agent: { id: "SYS", name: "PagerDuty" }, channel: { type: "auto", summary: "Auto-escalated" } },
        ],
      },
      customFields: { custom_fields: CUSTOM_FIELDS_3 },
      templates: {
        templates: [
          { id: "TPL001", name: "P1 Status Update", description: "Standard P1 status update template", templated_type: "status_update" },
          { id: "TPL002", name: "Postmortem Draft", description: "Postmortem document template", templated_type: "postmortem" },
        ],
      },
    });

    const result = await incidentContextHandler(
      { incident_id: "P1A2B3C", mode: "TRIAGE" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("High error rate on payment-service");
    expect(result.content).toContain("triggered");
    expect(result.content).toContain("payment-service");
    expect(result.content).toContain("critical");
    expect(result.content).toContain("Deploy payment-service v2.3.1");
    expect(result.content).toContain("Config change: increased timeout to 30s");
    expect(result.content).toContain("Environment");
    expect(result.content).toContain("Affected Customers");
    expect(result.content).toContain("Runbook URL");
    expect(result.content).toContain("P1A2B3C");
    expect(result.content).toContain("TRIAGE");
    expect(result.content).not.toContain("P1 Status Update");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("unacknowledged"))).toBe(true);
    expect(result.hints.some((h) => h.includes("change events correlated"))).toBe(true);
    expect(result.hints.some((h) => h.includes("P1 response protocol"))).toBe(true);
  });

  it("raises error when incident not found", async () => {
    globalThis.fetch = mockPDEndpoints({ incidentStatus: 404 });
    await expect(
      incidentContextHandler({ incident_id: "P9999ZZ", mode: "TRIAGE" }, makeCtx()),
    ).rejects.toThrow();
  });

  it("degrades gracefully when service endpoint returns 404", async () => {
    const INCIDENT_DB = {
      id: "P1A2B3C",
      title: "Database connection failures",
      status: "acknowledged",
      urgency: "high",
      incident_number: 55,
      created_at: "2026-03-18T11:00:00Z",
      last_status_change_at: "2026-03-18T11:01:00Z",
      service: { id: "SVC_DELETED", name: "legacy-db-service", type: "service" },
      escalation_policy: { id: "EP002", name: "DB On-Call" },
      assigned_to: [{ at: "2026-03-18T11:01:00Z", assignee: { id: "U002", name: "Bob" } }],
      teams: [],
      priority: null,
      acknowledgements: [{ at: "2026-03-18T11:01:00Z", acknowledger: { id: "U002", name: "Bob" } }],
    };

    globalThis.fetch = mockPDEndpoints({
      incident: { incident: INCIDENT_DB },
      serviceStatus: 404,
      changeEvents: {
        change_events: [
          { id: "CE010", summary: "Migrate DB schema v4.5", type: "deployment", source: "Flyway", timestamp: "2026-03-18T10:50:00Z", integration: [{ service: { id: "SVC_DELETED", name: "legacy-db-service" } }] },
        ],
      },
      logEntries: { log_entries: [] },
      customFields: {
        custom_fields: [{ id: "CF010", name: "severity", display_name: "Severity", value: "SEV2", datatype: "string" }],
      },
      templates: {
        templates: [{ id: "TPL001", name: "P1 Status Update", description: "Standard P1 status update template", templated_type: "status_update" }],
      },
    });

    const result = await incidentContextHandler(
      { incident_id: "P1A2B3C", mode: "STATUS_UPDATE" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Database connection failures");
    expect(result.content).toContain("unavailable");
    expect(result.content).toContain("P1 Status Update");
    expect(result.content).toContain("Severity");
    expect(result.content).toContain("SEV2");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("Service details unavailable"))).toBe(true);
  });

  it("handles incident with no related change events, log entries, or custom fields", async () => {
    const INCIDENT_SYNTHETIC = {
      id: "P0A0B0C",
      title: "Synthetic monitoring alert",
      status: "resolved",
      urgency: "low",
      incident_number: 100,
      created_at: "2026-03-18T08:00:00Z",
      last_status_change_at: "2026-03-18T08:30:00Z",
      service: { id: "SVC002", name: "synthetic-monitor", type: "service" },
      escalation_policy: { id: "EP003", name: "Synthetic Policy" },
      assigned_to: [],
      teams: [],
      priority: null,
      acknowledgements: [],
    };

    globalThis.fetch = mockPDEndpoints({
      incident: { incident: INCIDENT_SYNTHETIC },
      service: {
        service: {
          id: "SVC002",
          name: "synthetic-monitor",
          status: "active",
          description: "Synthetic uptime checks",
          escalation_policy: { id: "EP003", name: "Synthetic Policy" },
          teams: [],
        },
      },
      changeEvents: { change_events: [] },
      logEntries: { log_entries: [] },
      customFields: { custom_fields: [] },
      templates: { templates: [] },
    });

    const result = await incidentContextHandler(
      { incident_id: "P0A0B0C", mode: "POST_MORTEM" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Synthetic monitoring alert");
    expect(result.content).toContain("resolved");
    expect(result.content).toContain("0 change events, 0 log entries");
    expect(result.content).toContain("No change events found");
    expect(result.content).toContain("No log entries found");
    expect(result.content).toContain("No custom fields found");
    expect(Array.isArray(result.hints)).toBe(true);
  });

  it("POST_MORTEM mode returns full sorted log timeline and all change events", async () => {
    const INCIDENT_PM = {
      id: "P2C3D4E",
      title: "Payment gateway timeout cascade",
      status: "resolved",
      urgency: "high",
      incident_number: 77,
      created_at: "2026-03-17T14:00:00Z",
      last_status_change_at: "2026-03-17T16:30:00Z",
      service: { id: "SVC003", name: "payment-gateway", type: "service" },
      escalation_policy: { id: "EP001", name: "Payments On-Call" },
      assigned_to: [{ at: "2026-03-17T14:05:00Z", assignee: { id: "U003", name: "Carol" } }],
      teams: [{ id: "T001", name: "Payments Team" }],
      priority: { id: "PR001", name: "P1" },
      acknowledgements: [{ at: "2026-03-17T14:05:00Z", acknowledger: { id: "U003", name: "Carol" } }],
    };

    globalThis.fetch = mockPDEndpoints({
      incident: { incident: INCIDENT_PM },
      service: {
        service: {
          id: "SVC003",
          name: "payment-gateway",
          status: "active",
          description: "External payment gateway integration",
          escalation_policy: { id: "EP001", name: "Payments On-Call" },
          teams: [{ id: "T001", name: "Payments Team" }],
        },
      },
      changeEvents: {
        change_events: [
          { id: "CE020", summary: "Deploy payment-gateway v1.9.0", type: "deployment", source: "CircleCI", timestamp: "2026-03-17T13:55:00Z", integration: [{ service: { id: "SVC003", name: "payment-gateway" } }] },
          { id: "CE021", summary: "TLS cert rotation for gateway endpoint", type: "configuration", source: "Vault", timestamp: "2026-03-17T13:40:00Z", integration: [{ service: { id: "SVC003", name: "payment-gateway" } }] },
          { id: "CE022", summary: "DB connection pool size increased to 200", type: "configuration", source: "Terraform", timestamp: "2026-03-17T13:30:00Z", integration: [{ service: { id: "SVC003", name: "payment-gateway" } }] },
        ],
      },
      logEntries: {
        log_entries: [
          { id: "LE010", type: "notify_log_entry", summary: "Notified Carol via SMS", created_at: "2026-03-17T14:00:10Z", agent: { id: "SYS", name: "PagerDuty" }, channel: { type: "sms", summary: "Notification" } },
          { id: "LE011", type: "acknowledge_log_entry", summary: "Carol acknowledged", created_at: "2026-03-17T14:05:00Z", agent: { id: "U003", name: "Carol" }, channel: { type: "web", summary: "Web ack" } },
          { id: "LE012", type: "annotate_log_entry", summary: "Root cause: cert rotation caused connection reset", created_at: "2026-03-17T15:00:00Z", agent: { id: "U003", name: "Carol" }, channel: { type: "web", summary: "Note added" } },
          { id: "LE013", type: "resolve_log_entry", summary: "Carol resolved after rollback", created_at: "2026-03-17T16:30:00Z", agent: { id: "U003", name: "Carol" }, channel: { type: "web", summary: "Resolved" } },
        ],
      },
      customFields: {
        custom_fields: [
          { id: "CF020", name: "environment", display_name: "Environment", value: "production", datatype: "string" },
          { id: "CF021", name: "mttr_minutes", display_name: "MTTR (minutes)", value: "150", datatype: "string" },
        ],
      },
      templates: {
        templates: [{ id: "TPL001", name: "P1 Status Update", description: "Standard P1 status update", templated_type: "status_update" }],
      },
    });

    const result = await incidentContextHandler(
      { incident_id: "P2C3D4E", mode: "POST_MORTEM" },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Payment gateway timeout cascade");
    expect(result.content).toContain("resolved");
    expect(result.content).toContain("P1");
    expect(result.content).toContain("3 change events, 4 log entries");
    expect(result.content).toContain("Deploy payment-gateway v1.9.0");
    expect(result.content).toContain("TLS cert rotation for gateway endpoint");
    expect(result.content).toContain("DB connection pool size increased to 200");
    expect(result.content).toContain("Notified Carol via SMS");
    expect(result.content).toContain("Carol acknowledged");
    expect(result.content).toContain("Root cause: cert rotation caused connection reset");
    expect(result.content).toContain("Carol resolved after rollback");
    expect(result.content).toContain("Environment");
    expect(result.content).toContain("MTTR (minutes)");
    expect(result.content).not.toContain("P1 Status Update");
    expect(Array.isArray(result.hints)).toBe(true);
  });
});

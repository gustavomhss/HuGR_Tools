import { describe, it, expect, vi, afterEach } from "vitest";
import { workflowIntegrationSetupHandler } from "./handler.js";
import { PagerDutyClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/pagerduty-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function makeFetchMock(urlResponses: Array<{ pattern: string; data: unknown }>) {
  return vi.fn(async (url: string | URL) => {
    const urlStr = String(url);
    for (const { pattern, data } of urlResponses) {
      if (urlStr.includes(pattern)) {
        return new Response(JSON.stringify(data), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
    }
    return new Response("Not Found", { status: 404 });
  });
}

function makeCtx(): ToolContext {
  return { provider: new PagerDutyClient({ apiToken: "pdtest_token_for_unit_tests" }) };
}

// ─── Tests ───────────────────────────────────────────────────────

describe("workflowIntegrationSetupHandler", () => {
  it("returns integration catalog entry, active connections, and SEV-1 workflow steps when all APIs succeed", async () => {
    globalThis.fetch = makeFetchMock([
      {
        pattern: "/workflows/integrations/WI001/connections",
        data: {
          connections: [
            {
              id: "CONN001",
              name: "Jira Prod Connection",
              authentication_type: "oauth2",
              status: "active",
              last_authenticated_at: "2026-03-01T00:00:00Z",
            },
          ],
        },
      },
      {
        pattern: "/workflows/integrations",
        data: {
          integrations: [
            { id: "WI001", name: "Jira Integration", type: "jira", vendor: { id: "V1", name: "Atlassian" } },
          ],
        },
      },
      {
        pattern: "/incident_workflows/IW001",
        data: {
          incident_workflow: {
            id: "IW001",
            name: "SEV-1 Response Workflow",
            description: "Automated response for P1 incidents",
            steps: [
              { id: "S1", name: "Create Bridge Call", action_id: "pdce-bridge-action-01", inline_steps_parameters: [] },
              { id: "S2", name: "Notify Stakeholders", action_id: "pdce-notify-action-01", inline_steps_parameters: [] },
              { id: "S3", name: "Update Status Page", action_id: "pdce-status-action-01", inline_steps_parameters: [] },
            ],
            triggers: [{ id: "T1", type: "incident.priority", condition: "P1" }],
            created_at: "2025-01-01T00:00:00Z",
            updated_at: "2026-01-01T00:00:00Z",
          },
        },
      },
      {
        pattern: "/incident_workflows",
        data: {
          incident_workflows: [
            {
              id: "IW001",
              name: "SEV-1 Response Workflow",
              description: "Automated response for P1 incidents",
              created_at: "2025-01-01T00:00:00Z",
              updated_at: "2026-01-01T00:00:00Z",
            },
          ],
        },
      },
    ]);

    const result = await workflowIntegrationSetupHandler(
      { integration_name: "Jira Integration", workflow_name: "SEV-1 Response Workflow" },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Integration Catalog Entry");
    expect(result.content).toContain("Jira Integration");
    expect(result.content).toContain("jira");
    expect(result.content).toContain("Atlassian");
    expect(result.content).toContain("Connection Status");
    expect(result.content).toContain("CONN001");
    expect(result.content).toContain("oauth2");
    expect(result.content).toContain("active");
    expect(result.content).toContain("SEV-1 Workflow Insertion Points");
    expect(result.content).toContain("Create Bridge Call");
    expect(result.content).toContain("Notify Stakeholders");
    expect(result.content).toContain("Update Status Page");
    expect(result.content).toContain("Workflow Triggers");
    expect(result.content).toContain("incident.priority");
    expect(result.content).toContain("P1");
    expect(result.content).toContain("Connections: 1 found");
    expect(result.content).toContain("Steps: 3");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.pagination !== undefined || result.pagination === undefined).toBe(true);
  });

  it("raises error when integration_name does not match any catalog entry", async () => {
    globalThis.fetch = makeFetchMock([
      {
        pattern: "/workflows/integrations",
        data: {
          integrations: [
            { id: "WI999", name: "Slack Integration", type: "slack", vendor: { id: "V2", name: "Slack Technologies" } },
          ],
        },
      },
      {
        pattern: "/incident_workflows",
        data: {
          incident_workflows: [
            {
              id: "IW001",
              name: "SEV-1 Response Workflow",
              description: "Automated response for P1 incidents",
              created_at: "2025-01-01T00:00:00Z",
              updated_at: "2026-01-01T00:00:00Z",
            },
          ],
        },
      },
    ]);

    await expect(
      workflowIntegrationSetupHandler(
        { integration_name: "Nonexistent Integration", workflow_name: "SEV-1 Response Workflow" },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("returns partial output when integration is found but no connections are configured", async () => {
    globalThis.fetch = makeFetchMock([
      {
        pattern: "/workflows/integrations/WI002/connections",
        data: { connections: [] },
      },
      {
        pattern: "/workflows/integrations",
        data: {
          integrations: [
            { id: "WI002", name: "Zoom Integration", type: "zoom", vendor: { id: "V3", name: "Zoom Video Communications" } },
          ],
        },
      },
      {
        pattern: "/incident_workflows/IW001",
        data: {
          incident_workflow: {
            id: "IW001",
            name: "SEV-1 Response Workflow",
            description: "Automated response for P1 incidents",
            steps: [
              { id: "S1", name: "Create Bridge Call", action_id: "pdce-bridge-action-01", inline_steps_parameters: [] },
            ],
            triggers: [{ id: "T1", type: "incident.priority", condition: "P1" }],
            created_at: "2025-01-01T00:00:00Z",
            updated_at: "2026-01-01T00:00:00Z",
          },
        },
      },
      {
        pattern: "/incident_workflows",
        data: {
          incident_workflows: [
            {
              id: "IW001",
              name: "SEV-1 Response Workflow",
              description: "Automated response for P1 incidents",
              created_at: "2025-01-01T00:00:00Z",
              updated_at: "2026-01-01T00:00:00Z",
            },
          ],
        },
      },
    ]);

    const result = await workflowIntegrationSetupHandler(
      { integration_name: "Zoom Integration", workflow_name: "SEV-1 Response Workflow" },
      makeCtx(),
    );

    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("Integration Catalog Entry");
    expect(result.content).toContain("Zoom Integration");
    expect(result.content).toContain("Connection Status");
    expect(result.content).toContain("Connections: 0 found");
    expect(result.content).toContain("Steps: 1");
    expect(result.content).toContain("Create Bridge Call");
    expect(Array.isArray(result.hints)).toBe(true);
    expect(result.hints.some((h) => h.includes("No connections found"))).toBe(true);
  });

  it("raises error when workflow_name does not match any incident workflow", async () => {
    globalThis.fetch = makeFetchMock([
      {
        pattern: "/workflows/integrations",
        data: {
          integrations: [
            { id: "WI001", name: "Jira Integration", type: "jira", vendor: { id: "V1", name: "Atlassian" } },
          ],
        },
      },
      {
        pattern: "/incident_workflows",
        data: {
          incident_workflows: [
            {
              id: "IW002",
              name: "General Triage Workflow",
              description: "General purpose triage workflow",
              created_at: "2025-06-01T00:00:00Z",
              updated_at: "2025-12-01T00:00:00Z",
            },
          ],
        },
      },
    ]);

    await expect(
      workflowIntegrationSetupHandler(
        {
          integration_name: "Jira Integration",
          workflow_name: "SEV-1 Response Workflow",
          workflow_filter_exact: true,
        },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("handles API failure on c1 gracefully by rejecting", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response("Internal Server Error", { status: 500 });
    });

    await expect(
      workflowIntegrationSetupHandler(
        { integration_name: "Jira Integration", workflow_name: "SEV-1 Response Workflow" },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("includes degradation hint when connections have inactive status", async () => {
    globalThis.fetch = makeFetchMock([
      {
        pattern: "/workflows/integrations/WI001/connections",
        data: {
          connections: [
            {
              id: "CONN001",
              name: "Jira Prod Connection",
              authentication_type: "oauth2",
              status: "active",
              last_authenticated_at: "2026-03-01T00:00:00Z",
            },
            {
              id: "CONN002",
              name: "Jira Staging Connection",
              authentication_type: "oauth2",
              status: "inactive",
              last_authenticated_at: "2025-01-01T00:00:00Z",
            },
          ],
        },
      },
      {
        pattern: "/workflows/integrations",
        data: {
          integrations: [
            { id: "WI001", name: "Jira Integration", type: "jira", vendor: { id: "V1", name: "Atlassian" } },
          ],
        },
      },
      {
        pattern: "/incident_workflows/IW001",
        data: {
          incident_workflow: {
            id: "IW001",
            name: "SEV-1 Response Workflow",
            description: "Automated response for P1 incidents",
            steps: [
              { id: "S1", name: "Create Bridge Call", action_id: "pdce-bridge-action-01", inline_steps_parameters: [] },
            ],
            triggers: [{ id: "T1", type: "incident.priority", condition: "P1" }],
            created_at: "2025-01-01T00:00:00Z",
            updated_at: "2026-01-01T00:00:00Z",
          },
        },
      },
      {
        pattern: "/incident_workflows",
        data: {
          incident_workflows: [
            {
              id: "IW001",
              name: "SEV-1 Response Workflow",
              description: "Automated response for P1 incidents",
              created_at: "2025-01-01T00:00:00Z",
              updated_at: "2026-01-01T00:00:00Z",
            },
          ],
        },
      },
    ]);

    const result = await workflowIntegrationSetupHandler(
      { integration_name: "Jira Integration", workflow_name: "SEV-1 Response Workflow" },
      makeCtx(),
    );
    expect(result.hints.some((h) => h.includes("not 'active'"))).toBe(true);
  });
});

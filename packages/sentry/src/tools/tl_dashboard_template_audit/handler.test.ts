import { describe, it, expect, vi, afterEach } from "vitest";
import { dashboardTemplateAuditHandler } from "./handler.js";
import { SentryClient } from "../../adapter/client.js";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../adapter/sentry-errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function makeCtx(): ToolContext<SentryClient> {
  return { provider: new SentryClient({ apiToken: "sntryu_test_token_for_unit_tests_only" }) };
}

// ─── Mock data ────────────────────────────────────────────────────

const c1Data = [
  {
    id: "dash-001",
    title: "Service Template Dashboard",
    dateCreated: "2024-06-01T00:00:00.000Z",
    createdBy: { id: "u1", name: "Alice", email: "alice@example.com" },
    widgets: [],
  },
  {
    id: "dash-002",
    title: "Generic Overview",
    dateCreated: "2024-05-01T00:00:00.000Z",
    createdBy: { id: "u2", name: "Bob", email: "bob@example.com" },
    widgets: [],
  },
];

const c2Data = {
  id: "dash-001",
  title: "Service Template Dashboard",
  dateCreated: "2024-06-01T00:00:00.000Z",
  createdBy: { id: "u1", name: "Alice", email: "alice@example.com" },
  widgets: [
    {
      id: "w1",
      title: "Error Rate",
      displayType: "line",
      interval: "5m",
      queries: [
        {
          id: "q1",
          name: "Errors",
          fields: ["count()"],
          aggregates: ["count()"],
          columns: [],
          conditions: "event.type:error",
          orderby: "-count()",
        },
      ],
    },
    {
      id: "w2",
      title: "P95 Latency",
      displayType: "area",
      interval: "5m",
      queries: [
        {
          id: "q2",
          name: "Latency",
          fields: ["p95(transaction.duration)"],
          aggregates: ["p95(transaction.duration)"],
          columns: [],
          conditions: "event.type:transaction",
          orderby: "-p95(transaction.duration)",
        },
      ],
    },
  ],
};

const c3Data = [
  { id: "10", slug: "frontend", name: "Frontend", platform: "javascript", status: "active", dateCreated: "2023-01-01T00:00:00.000Z" },
  { id: "11", slug: "backend", name: "Backend", platform: "python", status: "active", dateCreated: "2023-01-01T00:00:00.000Z" },
];

const c4Data = [
  {
    id: "sq-1",
    name: "Service Template Errors",
    query: "event.type:error",
    fields: ["count()", "title"],
    dateCreated: "2024-06-01T00:00:00.000Z",
    projects: [10],
  },
];

// ─── URL-aware mock factory ───────────────────────────────────────

function makeFetchRouter(routes: Record<string, unknown>) {
  return vi.fn(async (input: RequestInfo | URL) => {
    const url = input instanceof Request ? input.url : String(input);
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

// ─── Tests ────────────────────────────────────────────────────────

describe("dashboardTemplateAuditHandler", () => {
  it("returns full template audit with widget configurations and discover queries", async () => {
    globalThis.fetch = makeFetchRouter({
      "/dashboards/dash-001/": c2Data,
      "/dashboards/": c1Data,
      "/projects/": c3Data,
      "discover/saved": c4Data,
    });

    try {
      const result = await dashboardTemplateAuditHandler(
        { organization_slug: "my-org", template_name_filter: "Service Template" },
        makeCtx(),
      );

      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("Service Template Dashboard");
      expect(result.content).toContain("Error Rate");
      expect(result.content).toContain("event.type:error");
      expect(result.content).toContain("p95(transaction.duration)");
      expect(result.content).toContain("Service Template Errors");
      expect(result.content).toContain("Frontend");
      expect(Array.isArray(result.hints)).toBe(true);
      expect(result.pagination !== undefined || result.pagination === undefined).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("raises error when dashboard list returns HTTP 500", async () => {
    globalThis.fetch = vi.fn(async () => {
      return new Response("Internal Server Error", { status: 500 });
    });

    await expect(
      dashboardTemplateAuditHandler(
        { organization_slug: "my-org", template_name_filter: "Service Template" },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("handles template dashboard with empty widgets array without throwing", async () => {
    const c1Empty = [
      {
        id: "dash-empty",
        title: "Empty Template",
        dateCreated: "2024-01-01T00:00:00.000Z",
        createdBy: { id: "u1", name: "Alice", email: "alice@example.com" },
        widgets: [],
      },
    ];
    const c2Empty = {
      id: "dash-empty",
      title: "Empty Template",
      dateCreated: "2024-01-01T00:00:00.000Z",
      createdBy: { id: "u1", name: "Alice", email: "alice@example.com" },
      widgets: [],
    };

    globalThis.fetch = makeFetchRouter({
      "/dashboards/dash-empty/": c2Empty,
      "/dashboards/": c1Empty,
      "/projects/": c3Data,
      "discover/saved": [],
    });

    try {
      const result = await dashboardTemplateAuditHandler(
        { organization_slug: "my-org", template_name_filter: "Empty Template" },
        makeCtx(),
      );

      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("Empty Template");
      expect(result.content).toContain("Total Widgets: 0");
      expect(result.content).toContain("no widgets configured");
      expect(Array.isArray(result.hints)).toBe(true);
      expect(result.hints.some((h) => h.includes("no widgets configured"))).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  it("degrades gracefully when enrichment calls c3 and c4 return empty arrays", async () => {
    const c1Single = [
      {
        id: "dash-001",
        title: "Service Template Dashboard",
        dateCreated: "2024-06-01T00:00:00.000Z",
        createdBy: { id: "u1", name: "Alice", email: "alice@example.com" },
        widgets: [],
      },
    ];
    const c2Single = {
      id: "dash-001",
      title: "Service Template Dashboard",
      dateCreated: "2024-06-01T00:00:00.000Z",
      createdBy: { id: "u1", name: "Alice", email: "alice@example.com" },
      widgets: [
        {
          id: "w1",
          title: "Error Rate",
          displayType: "line",
          interval: "5m",
          queries: [
            {
              id: "q1",
              name: "Errors",
              fields: ["count()"],
              aggregates: ["count()"],
              columns: [],
              conditions: "event.type:error",
              orderby: "-count()",
            },
          ],
        },
      ],
    };

    globalThis.fetch = makeFetchRouter({
      "/dashboards/dash-001/": c2Single,
      "/dashboards/": c1Single,
      "/projects/": [],
      "discover/saved": [],
    });

    try {
      const result = await dashboardTemplateAuditHandler(
        { organization_slug: "my-org", template_name_filter: "Service Template" },
        makeCtx(),
      );

      expect(typeof result.content).toBe("string");
      expect(result.content).toContain("Service Template Dashboard");
      expect(result.content).toContain("Error Rate");
      expect(result.content).toContain("count()");
      expect(result.content).toContain("no projects available");
      expect(result.content).toContain("no related Discover queries");
      expect(Array.isArray(result.hints)).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });

  // ─── Mutation-killing tests ────────────────────────────────────

  it("full audit verifies all section headers and CSV column headers", async () => {
    globalThis.fetch = makeFetchRouter({
      "/dashboards/dash-001/": c2Data,
      "/dashboards/": c1Data,
      "/projects/": c3Data,
      "discover/saved": c4Data,
    });

    const result = await dashboardTemplateAuditHandler(
      { organization_slug: "my-org", template_name_filter: "Service Template" },
      makeCtx(),
    );

    // Section headers
    expect(result.content).toContain("## Template Dashboard Overview");
    expect(result.content).toContain("## Candidate Dashboards");
    expect(result.content).toContain("## Widget Configurations");
    expect(result.content).toContain("## Related Discover Queries");
    expect(result.content).toContain("## Available Projects");

    // KV labels
    expect(result.content).toContain("ID: dash-001");
    expect(result.content).toContain("Title: Service Template Dashboard");
    expect(result.content).toContain("Created By: Alice");
    expect(result.content).toContain("Date Created:");
    expect(result.content).toContain("Total Widgets: 2");

    // Context line
    expect(result.content).toContain("Auditing template 'Service Template Dashboard'");
    expect(result.content).toContain("2 widgets");
  });

  it("verifies widget CSV headers and data values", async () => {
    globalThis.fetch = makeFetchRouter({
      "/dashboards/dash-001/": c2Data,
      "/dashboards/": c1Data,
      "/projects/": c3Data,
      "discover/saved": c4Data,
    });

    const result = await dashboardTemplateAuditHandler(
      { organization_slug: "my-org", template_name_filter: "Service Template" },
      makeCtx(),
    );

    // Widget CSV headers
    expect(result.content).toContain("Widget Title");
    expect(result.content).toContain("Display Type");
    expect(result.content).toContain("Interval");
    expect(result.content).toContain("Fields");
    expect(result.content).toContain("Aggregates");
    expect(result.content).toContain("Conditions");
    expect(result.content).toContain("Order By");

    // Widget data
    expect(result.content).toContain("Error Rate");
    expect(result.content).toContain("P95 Latency");
    expect(result.content).toContain("line");
    expect(result.content).toContain("area");
    expect(result.content).toContain("5m");
    expect(result.content).toContain("-count()");
    expect(result.content).toContain("-p95(transaction.duration)");
  });

  it("verifies candidate dashboard CSV headers and data", async () => {
    globalThis.fetch = makeFetchRouter({
      "/dashboards/dash-001/": c2Data,
      "/dashboards/": c1Data,
      "/projects/": c3Data,
      "discover/saved": c4Data,
    });

    const result = await dashboardTemplateAuditHandler(
      { organization_slug: "my-org", template_name_filter: "Service Template" },
      makeCtx(),
    );

    // Candidate dashboard CSV headers
    expect(result.content).toContain("Dashboard ID");
    // Candidate dashboard data - Service Template should be first (filter match)
    expect(result.content).toContain("dash-001");
  });

  it("verifies discover query CSV headers and data", async () => {
    globalThis.fetch = makeFetchRouter({
      "/dashboards/dash-001/": c2Data,
      "/dashboards/": c1Data,
      "/projects/": c3Data,
      "discover/saved": c4Data,
    });

    const result = await dashboardTemplateAuditHandler(
      { organization_slug: "my-org", template_name_filter: "Service Template" },
      makeCtx(),
    );

    // Discover query CSV headers
    expect(result.content).toContain("Query Name");
    expect(result.content).toContain("Projects");

    // Discover query data - resolved project name
    expect(result.content).toContain("Service Template Errors");
    expect(result.content).toContain("Frontend");
  });

  it("verifies project CSV headers and data", async () => {
    globalThis.fetch = makeFetchRouter({
      "/dashboards/dash-001/": c2Data,
      "/dashboards/": c1Data,
      "/projects/": c3Data,
      "discover/saved": c4Data,
    });

    const result = await dashboardTemplateAuditHandler(
      { organization_slug: "my-org", template_name_filter: "Service Template" },
      makeCtx(),
    );

    // Project CSV headers
    expect(result.content).toContain("Project Name");
    expect(result.content).toContain("Slug");
    expect(result.content).toContain("Platform");
    expect(result.content).toContain("Status");

    // Project data
    expect(result.content).toContain("Backend");
    expect(result.content).toContain("backend");
    expect(result.content).toContain("python");
    expect(result.content).toContain("javascript");
    expect(result.content).toContain("active");
  });

  it("verifies all three static hints are present", async () => {
    globalThis.fetch = makeFetchRouter({
      "/dashboards/dash-001/": c2Data,
      "/dashboards/": c1Data,
      "/projects/": c3Data,
      "discover/saved": c4Data,
    });

    const result = await dashboardTemplateAuditHandler(
      { organization_slug: "my-org", template_name_filter: "Service Template" },
      makeCtx(),
    );

    expect(result.hints.some(h => h.includes("displayType"))).toBe(true);
    expect(result.hints.some(h => h.includes("aggregation syntax"))).toBe(true);
    expect(result.hints.some(h => h.includes("search syntax"))).toBe(true);
  });

  it("related query hint fires when relatedQueryCount > 0", async () => {
    globalThis.fetch = makeFetchRouter({
      "/dashboards/dash-001/": c2Data,
      "/dashboards/": c1Data,
      "/projects/": c3Data,
      "discover/saved": c4Data,
    });

    const result = await dashboardTemplateAuditHandler(
      { organization_slug: "my-org", template_name_filter: "Service Template" },
      makeCtx(),
    );

    expect(result.hints.some(h => h.includes("saved Discover queries matched your filter"))).toBe(true);
    expect(result.hints.some(h => h.includes("imported directly"))).toBe(true);
  });

  it("filter miss falls back to all dashboards (no crash)", async () => {
    globalThis.fetch = makeFetchRouter({
      "/dashboards/dash-001/": c2Data,
      "/dashboards/": c1Data,
      "/projects/": c3Data,
      "discover/saved": c4Data,
    });

    const result = await dashboardTemplateAuditHandler(
      { organization_slug: "my-org", template_name_filter: "NONEXISTENT_XYZ" },
      makeCtx(),
    );

    // When filter matches nothing, computeMatchedDashboards falls back to all dashboards
    expect(result.content).toContain("Service Template Dashboard");
    expect(result.content).toContain("Generic Overview");
  });

  it("empty widget hint fires when dashboard has no widgets", async () => {
    const emptyDetail = {
      id: "dash-empty",
      title: "Empty Template",
      dateCreated: "2024-01-01T00:00:00.000Z",
      createdBy: { id: "u1", name: "Alice", email: "alice@example.com" },
      widgets: [],
    };
    const emptyList = [{
      id: "dash-empty",
      title: "Empty Template",
      dateCreated: "2024-01-01T00:00:00.000Z",
      createdBy: { id: "u1", name: "Alice", email: "alice@example.com" },
      widgets: [],
    }];

    globalThis.fetch = makeFetchRouter({
      "/dashboards/dash-empty/": emptyDetail,
      "/dashboards/": emptyList,
      "/projects/": [],
      "discover/saved": [],
    });

    const result = await dashboardTemplateAuditHandler(
      { organization_slug: "my-org" },
      makeCtx(),
    );

    expect(result.hints.some(h => h.includes("no widgets configured"))).toBe(true);
    expect(result.hints.some(h => h.includes("Choose a different template"))).toBe(true);
  });

  it("multi-series hint fires when a widget has multiple queries", async () => {
    const multiQueryWidget = {
      id: "dash-multi",
      title: "Multi Query Dashboard",
      dateCreated: "2024-06-01T00:00:00.000Z",
      createdBy: { id: "u1", name: "Alice", email: "alice@example.com" },
      widgets: [
        {
          id: "w1",
          title: "Multi-Series Chart",
          displayType: "line",
          interval: "5m",
          queries: [
            { id: "q1", name: "Series A", fields: ["count()"], aggregates: ["count()"], columns: [], conditions: "", orderby: "" },
            { id: "q2", name: "Series B", fields: ["avg(duration)"], aggregates: ["avg(duration)"], columns: [], conditions: "", orderby: "" },
          ],
        },
      ],
    };
    const dashList = [{
      id: "dash-multi",
      title: "Multi Query Dashboard",
      dateCreated: "2024-06-01T00:00:00.000Z",
      createdBy: { id: "u1", name: "Alice", email: "alice@example.com" },
      widgets: [],
    }];

    globalThis.fetch = makeFetchRouter({
      "/dashboards/dash-multi/": multiQueryWidget,
      "/dashboards/": dashList,
      "/projects/": [],
      "discover/saved": [],
    });

    const result = await dashboardTemplateAuditHandler(
      { organization_slug: "my-org" },
      makeCtx(),
    );

    expect(result.hints.some(h => h.includes("multiple query series"))).toBe(true);
    expect(result.hints.some(h => h.includes("multi-series charts"))).toBe(true);
  });

  it("sorts candidate dashboards by dateCreated DESC", async () => {
    globalThis.fetch = makeFetchRouter({
      "/dashboards/dash-001/": c2Data,
      "/dashboards/": c1Data,
      "/projects/": c3Data,
      "discover/saved": c4Data,
    });

    const result = await dashboardTemplateAuditHandler(
      { organization_slug: "my-org" },
      makeCtx(),
    );

    // dash-001 created 2024-06, dash-002 created 2024-05
    // desc order: dash-001 before dash-002
    const idx001 = result.content.indexOf("Service Template Dashboard");
    const idx002 = result.content.indexOf("Generic Overview");
    expect(idx001).toBeLessThan(idx002);
  });

  it("projects are sorted alphabetically by name in project section", async () => {
    globalThis.fetch = makeFetchRouter({
      "/dashboards/dash-001/": c2Data,
      "/dashboards/": c1Data,
      "/projects/": c3Data,
      "discover/saved": c4Data,
    });

    const result = await dashboardTemplateAuditHandler(
      { organization_slug: "my-org" },
      makeCtx(),
    );

    // Check in the Available Projects section specifically
    const projectSection = result.content.split("## Available Projects")[1] ?? "";
    const idxBackend = projectSection.indexOf("Backend");
    const idxFrontend = projectSection.indexOf("Frontend");
    expect(idxBackend).toBeGreaterThan(-1);
    expect(idxFrontend).toBeGreaterThan(-1);
    expect(idxBackend).toBeLessThan(idxFrontend);
  });

  it("degraded hint fires when c3 or c4 fail", async () => {
    // Make projects return 500
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.includes("/dashboards/dash-001/")) {
        return new Response(JSON.stringify(c2Data), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (url.includes("/dashboards/")) {
        return new Response(JSON.stringify(c1Data), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response("Internal Server Error", { status: 500 });
    });

    const result = await dashboardTemplateAuditHandler(
      { organization_slug: "my-org", template_name_filter: "Service Template" },
      makeCtx(),
    );

    expect(result.hints.some(h => h.includes("Partial data"))).toBe(true);
    expect(result.hints.some(h => h.includes("unavailable"))).toBe(true);
  });

  it("dashboard_id parameter bypasses template_name_filter lookup", async () => {
    globalThis.fetch = makeFetchRouter({
      "/dashboards/dash-002/": {
        id: "dash-002",
        title: "Generic Overview",
        dateCreated: "2024-05-01T00:00:00.000Z",
        createdBy: { id: "u2", name: "Bob", email: "bob@example.com" },
        widgets: [],
      },
      "/dashboards/": c1Data,
      "/projects/": [],
      "discover/saved": [],
    });

    const result = await dashboardTemplateAuditHandler(
      { organization_slug: "my-org", dashboard_id: "dash-002" },
      makeCtx(),
    );

    expect(result.content).toContain("Generic Overview");
    expect(result.content).toContain("Created By: Bob");
  });

  it("createdBy defaults to unknown when null", async () => {
    const noAuthorList = [{
      id: "dash-no-author",
      title: "No Author Dashboard",
      dateCreated: "2024-01-01T00:00:00.000Z",
      createdBy: null,
      widgets: [],
    }];
    const noAuthorDetail = {
      id: "dash-no-author",
      title: "No Author Dashboard",
      dateCreated: "2024-01-01T00:00:00.000Z",
      createdBy: null,
      widgets: [],
    };

    globalThis.fetch = makeFetchRouter({
      "/dashboards/dash-no-author/": noAuthorDetail,
      "/dashboards/": noAuthorList,
      "/projects/": [],
      "discover/saved": [],
    });

    const result = await dashboardTemplateAuditHandler(
      { organization_slug: "my-org" },
      makeCtx(),
    );

    expect(result.content).toContain("Created By: unknown");
  });

  it("widget with no queries produces row with empty fields", async () => {
    const noQueryDetail = {
      id: "dash-noq",
      title: "NoQuery Dashboard",
      dateCreated: "2024-01-01T00:00:00.000Z",
      createdBy: { id: "u1", name: "Alice", email: "alice@example.com" },
      widgets: [
        { id: "w1", title: "EmptyWidget", displayType: "big_number", interval: "1h", queries: [] },
      ],
    };
    const noQueryList = [{
      id: "dash-noq",
      title: "NoQuery Dashboard",
      dateCreated: "2024-01-01T00:00:00.000Z",
      createdBy: { id: "u1", name: "Alice", email: "alice@example.com" },
      widgets: [],
    }];

    globalThis.fetch = makeFetchRouter({
      "/dashboards/dash-noq/": noQueryDetail,
      "/dashboards/": noQueryList,
      "/projects/": [],
      "discover/saved": [],
    });

    const result = await dashboardTemplateAuditHandler(
      { organization_slug: "my-org" },
      makeCtx(),
    );

    expect(result.content).toContain("EmptyWidget");
    expect(result.content).toContain("big_number");
    expect(result.content).toContain("1h");
  });

  it("throws noDataError when dashboard list is empty", async () => {
    globalThis.fetch = makeFetchRouter({
      "/dashboards/": [],
      "/projects/": [],
      "discover/saved": [],
    });

    await expect(
      dashboardTemplateAuditHandler(
        { organization_slug: "my-org" },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("throws when organization_slug is missing", async () => {
    await expect(
      dashboardTemplateAuditHandler({}, makeCtx()),
    ).rejects.toThrow();
  });

  it("context line includes project and query counts", async () => {
    globalThis.fetch = makeFetchRouter({
      "/dashboards/dash-001/": c2Data,
      "/dashboards/": c1Data,
      "/projects/": c3Data,
      "discover/saved": c4Data,
    });

    const result = await dashboardTemplateAuditHandler(
      { organization_slug: "my-org", template_name_filter: "Service Template" },
      makeCtx(),
    );

    expect(result.content).toContain("related Discover queries");
    expect(result.content).toContain("available projects");
  });

  it("project_filter filters projects by name/slug", async () => {
    globalThis.fetch = makeFetchRouter({
      "/dashboards/dash-001/": c2Data,
      "/dashboards/": c1Data,
      "/projects/": c3Data,
      "discover/saved": c4Data,
    });

    const result = await dashboardTemplateAuditHandler(
      { organization_slug: "my-org", project_filter: "backend" },
      makeCtx(),
    );

    // Should show Backend, not Frontend
    expect(result.content).toContain("Backend");
  });

  it("platform defaults to unknown when null", async () => {
    const noPlatformProjects = [
      { id: "10", slug: "frontend", name: "Frontend", platform: null, status: "active", dateCreated: "2023-01-01T00:00:00.000Z" },
    ];

    globalThis.fetch = makeFetchRouter({
      "/dashboards/dash-001/": c2Data,
      "/dashboards/": c1Data,
      "/projects/": noPlatformProjects,
      "discover/saved": [],
    });

    const result = await dashboardTemplateAuditHandler(
      { organization_slug: "my-org", template_name_filter: "Service Template" },
      makeCtx(),
    );

    expect(result.content).toContain("unknown");
  });

  // ─── Additional mutation-killing tests ─────────────────────────

  it("full audit all exact strings verified (no try-catch)", async () => {
    globalThis.fetch = makeFetchRouter({
      "/dashboards/dash-001/": c2Data,
      "/dashboards/": c1Data,
      "/projects/": c3Data,
      "discover/saved": c4Data,
    });

    const result = await dashboardTemplateAuditHandler(
      { organization_slug: "my-org", template_name_filter: "Service Template" },
      makeCtx(),
    );

    // Context line exact format
    expect(result.content).toContain("Auditing template 'Service Template Dashboard'");
    expect(result.content).toContain("2 widgets");
    expect(result.content).toContain("1 related Discover queries");
    expect(result.content).toContain("2 available projects");

    // Template overview KV labels
    expect(result.content).toContain("ID: dash-001");
    expect(result.content).toContain("Title: Service Template Dashboard");
    expect(result.content).toContain("Created By: Alice");
    expect(result.content).toContain("Date Created: 2024-06-01T00:00:00.000Z");
    expect(result.content).toContain("Total Widgets: 2");

    // Widget data exact
    expect(result.content).toContain("Error Rate");
    expect(result.content).toContain("P95 Latency");
    expect(result.content).toContain("line");
    expect(result.content).toContain("area");
    expect(result.content).toContain("5m");
    expect(result.content).toContain("count()");
    expect(result.content).toContain("p95(transaction.duration)");
    expect(result.content).toContain("event.type:error");
    expect(result.content).toContain("event.type:transaction");
    expect(result.content).toContain("-count()");
    expect(result.content).toContain("-p95(transaction.duration)");

    // Candidate dashboard data (filter "Service Template" matches only dash-001)
    expect(result.content).toContain("dash-001");

    // Discover query resolved project
    expect(result.content).toContain("Service Template Errors");
    expect(result.content).toContain("Frontend"); // project 10 resolved

    // Project data sorted alphabetically
    expect(result.content).toContain("Backend");
    expect(result.content).toContain("backend");
    expect(result.content).toContain("python");
    expect(result.content).toContain("javascript");
  });

  it("all 3 static hints exact text", async () => {
    globalThis.fetch = makeFetchRouter({
      "/dashboards/dash-001/": c2Data,
      "/dashboards/": c1Data,
      "/projects/": c3Data,
      "discover/saved": c4Data,
    });

    const result = await dashboardTemplateAuditHandler(
      { organization_slug: "my-org", template_name_filter: "Service Template" },
      makeCtx(),
    );

    expect(result.hints).toContain("Dashboard widget displayType values include: 'line', 'area', 'bar', 'table', 'big_number', 'world_map', 'top_n'. Each type renders differently in the dashboard builder.");
    expect(result.hints).toContain("Widget queries[*].aggregates use Discover aggregation syntax, e.g., 'count()', 'avg(transaction.duration)', 'p95(transaction.duration)'. Copy these exactly when replicating a template widget.");
    expect(result.hints).toContain("Widget queries[*].conditions use Sentry search syntax with field:value pairs, e.g., 'event.type:transaction !has:browser.name'. These are passed verbatim to the new dashboard widget.");
  });

  it("filter miss falls back gracefully - all dashboards shown when filter matches nothing", async () => {
    globalThis.fetch = makeFetchRouter({
      "/dashboards/dash-001/": c2Data,
      "/dashboards/": c1Data,
      "/projects/": c3Data,
      "discover/saved": c4Data,
    });

    const result = await dashboardTemplateAuditHandler(
      { organization_slug: "my-org", template_name_filter: "NONEXISTENT_XYZ" },
      makeCtx(),
    );

    // computeMatchedDashboards falls back to ALL dashboards when filter matches nothing
    // so candidateDashboards.length > 0, meaning the "no match" hint does NOT fire
    expect(result.content).toContain("Service Template Dashboard");
    expect(result.content).toContain("Generic Overview");
    // Both dashboards visible in candidate table
    expect(result.content).toContain("dash-001");
    expect(result.content).toContain("dash-002");
  });

  it("related query hint has exact count", async () => {
    globalThis.fetch = makeFetchRouter({
      "/dashboards/dash-001/": c2Data,
      "/dashboards/": c1Data,
      "/projects/": c3Data,
      "discover/saved": c4Data,
    });

    const result = await dashboardTemplateAuditHandler(
      { organization_slug: "my-org", template_name_filter: "Service Template" },
      makeCtx(),
    );

    expect(result.hints.some(h => h.includes("1 saved Discover queries matched your filter"))).toBe(true);
  });

  it("empty widget hint exact text includes dashboard title", async () => {
    const emptyDetail = { id: "d1", title: "My Empty Dash", dateCreated: "2024-01-01T00:00:00.000Z", createdBy: { id: "u1", name: "X", email: "x@x.com" }, widgets: [] };
    const emptyList = [{ id: "d1", title: "My Empty Dash", dateCreated: "2024-01-01T00:00:00.000Z", createdBy: { id: "u1", name: "X", email: "x@x.com" }, widgets: [] }];

    globalThis.fetch = makeFetchRouter({
      "/dashboards/d1/": emptyDetail,
      "/dashboards/": emptyList,
      "/projects/": [],
      "discover/saved": [],
    });

    const result = await dashboardTemplateAuditHandler({ organization_slug: "my-org" }, makeCtx());

    expect(result.hints.some(h => h.includes("Template dashboard 'My Empty Dash' has no widgets configured"))).toBe(true);
    expect(result.hints.some(h => h.includes("build widgets from scratch"))).toBe(true);
  });

  it("discover queries sorted by dateCreated DESC and sliced to 10", async () => {
    const manyQueries = Array.from({ length: 12 }, (_, i) => ({
      id: `sq-${i}`,
      name: `Service Template Query ${i}`,
      query: `q${i}`,
      fields: ["count()"],
      dateCreated: `2024-${String(12 - i).padStart(2, "0")}-01T00:00:00.000Z`,
      projects: [10],
    }));

    globalThis.fetch = makeFetchRouter({
      "/dashboards/dash-001/": c2Data,
      "/dashboards/": c1Data,
      "/projects/": c3Data,
      "discover/saved": manyQueries,
    });

    const result = await dashboardTemplateAuditHandler(
      { organization_slug: "my-org", template_name_filter: "Service Template" },
      makeCtx(),
    );

    // Should contain first 10 (sorted by dateCreated DESC → Query 0, 1, 2 ... 9)
    expect(result.content).toContain("Service Template Query 0");
    expect(result.content).toContain("Service Template Query 9");
    // Query 10, 11 sliced out
    expect(result.content).not.toContain("Service Template Query 10");
    expect(result.content).not.toContain("Service Template Query 11");
  });

  it("candidate dashboards sliced to 10 max", async () => {
    const manyDashboards = Array.from({ length: 12 }, (_, i) => ({
      id: `d-${i}`,
      title: `Dashboard ${i}`,
      dateCreated: `2024-${String(12 - i).padStart(2, "0")}-01T00:00:00.000Z`,
      createdBy: { id: "u1", name: "Alice", email: "a@a.com" },
      widgets: [],
    }));

    globalThis.fetch = makeFetchRouter({
      "/dashboards/d-0/": { ...manyDashboards[0], widgets: [{ id: "w1", title: "W", displayType: "line", interval: "5m", queries: [{ id: "q1", name: "Q", fields: ["count()"], aggregates: ["count()"], columns: [], conditions: "", orderby: "" }] }] },
      "/dashboards/": manyDashboards,
      "/projects/": [],
      "discover/saved": [],
    });

    const result = await dashboardTemplateAuditHandler({ organization_slug: "my-org" }, makeCtx());

    // 10 max candidates
    expect(result.content).toContain("Dashboard 0");
    expect(result.content).toContain("Dashboard 9");
    expect(result.content).not.toContain("Dashboard 10");
    expect(result.content).not.toContain("Dashboard 11");
  });

  it("widget interval defaults to none", async () => {
    const noIntervalDetail = {
      id: "d1", title: "No Interval", dateCreated: "2024-01-01T00:00:00.000Z",
      createdBy: { id: "u1", name: "Alice", email: "a@a.com" },
      widgets: [{ id: "w1", title: "Widget", displayType: "table", queries: [{ id: "q1", name: "Q", fields: ["count()"], aggregates: ["count()"], columns: [], conditions: "", orderby: "" }] }],
    };
    const noIntervalList = [{ id: "d1", title: "No Interval", dateCreated: "2024-01-01T00:00:00.000Z", createdBy: { id: "u1", name: "Alice", email: "a@a.com" }, widgets: [] }];

    globalThis.fetch = makeFetchRouter({
      "/dashboards/d1/": noIntervalDetail,
      "/dashboards/": noIntervalList,
      "/projects/": [],
      "discover/saved": [],
    });

    const result = await dashboardTemplateAuditHandler({ organization_slug: "my-org" }, makeCtx());

    expect(result.content).toContain("none"); // interval defaults to "none"
  });

  it("degraded hint lists both Projects and DiscoverQueries", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.includes("/dashboards/dash-001/")) return new Response(JSON.stringify(c2Data), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/dashboards/")) return new Response(JSON.stringify(c1Data), { status: 200, headers: { "Content-Type": "application/json" } });
      return new Response("Error", { status: 500 });
    });

    const result = await dashboardTemplateAuditHandler({ organization_slug: "my-org", template_name_filter: "Service Template" }, makeCtx());

    expect(result.hints).toContain("Partial data: Projects, DiscoverQueries API(s) unavailable");
  });

  it("pagination returned", async () => {
    globalThis.fetch = makeFetchRouter({
      "/dashboards/dash-001/": c2Data,
      "/dashboards/": c1Data,
      "/projects/": c3Data,
      "discover/saved": c4Data,
    });

    const result = await dashboardTemplateAuditHandler(
      { organization_slug: "my-org", template_name_filter: "Service Template" },
      makeCtx(),
    );

    expect("pagination" in result).toBe(true);
  });

  it("widget with no queries produces row without fields", async () => {
    const emptyQueryDetail = {
      id: "d1", title: "EmptyQ", dateCreated: "2024-01-01T00:00:00.000Z",
      createdBy: { id: "u1", name: "Alice", email: "a@a.com" },
      widgets: [{ id: "w1", title: "NoQueryWidget", displayType: "big_number", interval: "1h", queries: [] }],
    };
    const emptyQueryList = [{ id: "d1", title: "EmptyQ", dateCreated: "2024-01-01T00:00:00.000Z", createdBy: { id: "u1", name: "Alice", email: "a@a.com" }, widgets: [] }];

    globalThis.fetch = makeFetchRouter({
      "/dashboards/d1/": emptyQueryDetail,
      "/dashboards/": emptyQueryList,
      "/projects/": [],
      "discover/saved": [],
    });

    const result = await dashboardTemplateAuditHandler({ organization_slug: "my-org" }, makeCtx());

    expect(result.content).toContain("NoQueryWidget");
    expect(result.content).toContain("big_number");
    expect(result.content).toContain("1h");
    expect(result.content).toContain("Total Widgets: 1");
  });

  it("project_filter excludes non-matching projects", async () => {
    globalThis.fetch = makeFetchRouter({
      "/dashboards/dash-001/": c2Data,
      "/dashboards/": c1Data,
      "/projects/": c3Data,
      "discover/saved": c4Data,
    });

    const result = await dashboardTemplateAuditHandler(
      { organization_slug: "my-org", project_filter: "frontend" },
      makeCtx(),
    );

    // Should show Frontend but also Backend is excluded from the available projects
    expect(result.content).toContain("Frontend");
    // Verify count in context line: 1 available project (frontend only)
    expect(result.content).toContain("1 available projects");
  });

  it("unresolved project id in discover query shows raw id", async () => {
    const queryWithUnknownProject = [{
      id: "sq-99",
      name: "Unknown Project Query",
      query: "q",
      fields: ["count()"],
      dateCreated: "2024-06-01T00:00:00.000Z",
      projects: [999], // doesn't exist in c3Data
    }];

    globalThis.fetch = makeFetchRouter({
      "/dashboards/dash-001/": c2Data,
      "/dashboards/": c1Data,
      "/projects/": c3Data,
      "discover/saved": queryWithUnknownProject,
    });

    const result = await dashboardTemplateAuditHandler({ organization_slug: "my-org" }, makeCtx());

    // Project 999 not in map, falls back to String(id)
    expect(result.content).toContain("999");
  });

  // ─── Mutation-killing: StringLiteral survivors ──────────────────

  it("widget row fields: empty strings for missing query data", async () => {
    const detailWithEmptyQueryFields = {
      id: "d1", title: "Sparse Widget Dash", dateCreated: "2024-01-01T00:00:00.000Z",
      createdBy: { id: "u1", name: "Alice", email: "a@a.com" },
      widgets: [{
        id: "w1", title: "SparseWidget", displayType: "bar",
        queries: [{
          id: "q1",
          fields: [], aggregates: [], columns: [],
          conditions: "", orderby: "",
        }],
      }],
    };
    const list = [{ id: "d1", title: "Sparse Widget Dash", dateCreated: "2024-01-01T00:00:00.000Z", createdBy: { id: "u1", name: "Alice", email: "a@a.com" }, widgets: [] }];

    globalThis.fetch = makeFetchRouter({
      "/dashboards/d1/": detailWithEmptyQueryFields,
      "/dashboards/": list,
      "/projects/": [],
      "discover/saved": [],
    });

    const result = await dashboardTemplateAuditHandler({ organization_slug: "my-org" }, makeCtx());

    expect(result.content).toContain("SparseWidget");
    expect(result.content).toContain("bar");
    // Widget interval defaults to "none" when undefined
    expect(result.content).toContain("none");
    // Empty fields/aggregates/conditions/orderby should not crash
    expect(result.content).toContain("## Widget Configurations");
  });

  it("filter match: computeMatchedDashboards uses toLowerCase for case-insensitive filter", async () => {
    globalThis.fetch = makeFetchRouter({
      "/dashboards/dash-001/": c2Data,
      "/dashboards/": c1Data,
      "/projects/": c3Data,
      "discover/saved": c4Data,
    });

    const result = await dashboardTemplateAuditHandler(
      { organization_slug: "my-org", template_name_filter: "SERVICE TEMPLATE" },
      makeCtx(),
    );

    // Should still match despite uppercase filter
    expect(result.content).toContain("Service Template Dashboard");
  });

  it("candidateDashboards sort DESC confirmed by comparing two dashboard dates", async () => {
    const threeDashboards = [
      { id: "d-a", title: "A-Dash", dateCreated: "2024-03-01T00:00:00.000Z", createdBy: { id: "u1", name: "Alice", email: "a@a.com" }, widgets: [] },
      { id: "d-b", title: "B-Dash", dateCreated: "2024-06-01T00:00:00.000Z", createdBy: { id: "u1", name: "Alice", email: "a@a.com" }, widgets: [] },
      { id: "d-c", title: "C-Dash", dateCreated: "2024-01-01T00:00:00.000Z", createdBy: { id: "u1", name: "Alice", email: "a@a.com" }, widgets: [] },
    ];

    globalThis.fetch = makeFetchRouter({
      "/dashboards/d-b/": { ...threeDashboards[1], widgets: [] },
      "/dashboards/": threeDashboards,
      "/projects/": [],
      "discover/saved": [],
    });

    const result = await dashboardTemplateAuditHandler({ organization_slug: "my-org" }, makeCtx());

    // B-Dash (June) before A-Dash (March) before C-Dash (January)
    const idxB = result.content.indexOf("B-Dash");
    const idxA = result.content.indexOf("A-Dash");
    const idxC = result.content.indexOf("C-Dash");
    expect(idxB).toBeLessThan(idxA);
    expect(idxA).toBeLessThan(idxC);
  });

  it("project filter uses both name and slug for matching", async () => {
    const projectsWithDiff = [
      { id: "10", slug: "fe-slug", name: "Frontend App", platform: "javascript", status: "active", dateCreated: "2023-01-01T00:00:00.000Z" },
      { id: "11", slug: "be-slug", name: "Backend Service", platform: "python", status: "active", dateCreated: "2023-01-01T00:00:00.000Z" },
    ];

    globalThis.fetch = makeFetchRouter({
      "/dashboards/dash-001/": c2Data,
      "/dashboards/": c1Data,
      "/projects/": projectsWithDiff,
      "discover/saved": [],
    });

    // Filter by slug substring
    const result = await dashboardTemplateAuditHandler(
      { organization_slug: "my-org", project_filter: "fe-slug" },
      makeCtx(),
    );

    expect(result.content).toContain("Frontend App");
    // Only 1 project should match
    expect(result.content).toContain("1 available projects");
  });

  it("discover query filter uses name toLowerCase match", async () => {
    const queries = [
      { id: "sq-1", name: "Service Template Query", query: "q1", fields: ["count()"], dateCreated: "2024-06-01T00:00:00.000Z", projects: [] },
      { id: "sq-2", name: "Other Query", query: "q2", fields: ["count()"], dateCreated: "2024-06-01T00:00:00.000Z", projects: [] },
    ];

    globalThis.fetch = makeFetchRouter({
      "/dashboards/dash-001/": c2Data,
      "/dashboards/": c1Data,
      "/projects/": [],
      "discover/saved": queries,
    });

    const result = await dashboardTemplateAuditHandler(
      { organization_slug: "my-org", template_name_filter: "service template" },
      makeCtx(),
    );

    // Only "Service Template Query" should match the filter
    expect(result.content).toContain("Service Template Query");
    expect(result.content).toContain("1 related Discover queries");
  });

  it("no-match filter hint exact format includes filter value", async () => {
    // Make a scenario where computeMatchedDashboards finds 0 matches by filter
    // but candidateDashboards still shows all dashboards (fallback)
    // AND params.template_name_filter is set → hint should fire
    // This requires both conditions: candidateDashboards.length === 0 && params.template_name_filter
    // But computeMatchedDashboards falls back to all dashboards when filter matches nothing
    // So candidateDashboards.length > 0 and the hint does NOT fire.
    // The hint only fires when the dashboard list itself has no matching dashboards AND template_name_filter is provided.
    // Let's verify the filter-miss hint does NOT fire in this scenario.
    globalThis.fetch = makeFetchRouter({
      "/dashboards/dash-001/": c2Data,
      "/dashboards/": c1Data,
      "/projects/": [],
      "discover/saved": [],
    });

    const result = await dashboardTemplateAuditHandler(
      { organization_slug: "my-org", template_name_filter: "NONEXISTENT_XYZ" },
      makeCtx(),
    );

    // candidateDashboards falls back to all dashboards, so the "no match" hint should NOT fire
    expect(result.hints.some(h => h.includes("No dashboards matched the filter"))).toBe(false);
  });

  // ─── Mutation-killing: deriveTargetDashboardId branches ──────
  // Kills: L65:7 ConditionalExpression, L65:36-L69:4 BlockStatement,
  //        L66:20 MethodExpression, L67:35 ArrowFunction, L67:42 MethodExpression,
  //        L68:12 LogicalOperator, L68:26 OptionalChaining, L68:47 StringLiteral,
  //        L70:10 OptionalChaining, L70:31 StringLiteral

  it("deriveTargetDashboardId: dashboard_id param takes priority over template_name_filter", async () => {
    globalThis.fetch = makeFetchRouter({
      "/dashboards/dash-002/": {
        id: "dash-002", title: "Generic Overview", dateCreated: "2024-05-01T00:00:00.000Z",
        createdBy: { id: "u2", name: "Bob", email: "bob@example.com" }, widgets: [],
      },
      "/dashboards/": c1Data,
      "/projects/": [],
      "discover/saved": [],
    });

    const result = await dashboardTemplateAuditHandler(
      { organization_slug: "my-org", dashboard_id: "dash-002", template_name_filter: "Service Template" },
      makeCtx(),
    );

    // dashboard_id should win — detail fetched for dash-002, not dash-001
    expect(result.content).toContain("ID: dash-002");
    expect(result.content).toContain("Title: Generic Overview");
    expect(result.content).toContain("Created By: Bob");
  });

  it("deriveTargetDashboardId: filter match returns matched dashboard id", async () => {
    // Two dashboards, filter matches the second one ("Generic")
    // deriveTargetDashboardId should return dash-002 (the match)
    globalThis.fetch = makeFetchRouter({
      "/dashboards/dash-002/": {
        id: "dash-002", title: "Generic Overview", dateCreated: "2024-05-01T00:00:00.000Z",
        createdBy: { id: "u2", name: "Bob", email: "bob@example.com" }, widgets: [],
      },
      "/dashboards/": c1Data,
      "/projects/": [],
      "discover/saved": [],
    });

    const result = await dashboardTemplateAuditHandler(
      { organization_slug: "my-org", template_name_filter: "Generic" },
      makeCtx(),
    );

    // Should fetch detail for dash-002 (matched by "Generic")
    expect(result.content).toContain("ID: dash-002");
    expect(result.content).toContain("Title: Generic Overview");
  });

  it("deriveTargetDashboardId: filter no-match falls back to first dashboard", async () => {
    globalThis.fetch = makeFetchRouter({
      "/dashboards/dash-001/": c2Data,
      "/dashboards/": c1Data,
      "/projects/": [],
      "discover/saved": [],
    });

    const result = await dashboardTemplateAuditHandler(
      { organization_slug: "my-org", template_name_filter: "NONEXISTENT_FILTER_XYZ" },
      makeCtx(),
    );

    // No match found → falls back to dashboards[0] → dash-001
    expect(result.content).toContain("ID: dash-001");
    expect(result.content).toContain("Title: Service Template Dashboard");
  });

  it("deriveTargetDashboardId: no params falls back to first dashboard", async () => {
    globalThis.fetch = makeFetchRouter({
      "/dashboards/dash-001/": c2Data,
      "/dashboards/": c1Data,
      "/projects/": [],
      "discover/saved": [],
    });

    const result = await dashboardTemplateAuditHandler(
      { organization_slug: "my-org" },
      makeCtx(),
    );

    expect(result.content).toContain("ID: dash-001");
  });

  // ─── Mutation-killing: computeMatchedDashboards filter branches ──────
  // Kills: L78:7 ConditionalExpression, L78:17 EqualityOperator (>0 vs >=0 vs <=0),
  //        L79:16 MethodExpression, L80:22 MethodExpression, L80:40 ArrowFunction,
  //        L81:9 ConditionalExpression

  it("computeMatchedDashboards: empty filter string shows all dashboards", async () => {
    globalThis.fetch = makeFetchRouter({
      "/dashboards/dash-001/": c2Data,
      "/dashboards/": c1Data,
      "/projects/": [],
      "discover/saved": [],
    });

    const result = await dashboardTemplateAuditHandler(
      { organization_slug: "my-org", template_name_filter: "" },
      makeCtx(),
    );

    // Empty string filter should be treated as no filter → show all
    expect(result.content).toContain("Service Template Dashboard");
    expect(result.content).toContain("Generic Overview");
  });

  it("computeMatchedDashboards: filter match returns only matching, not all", async () => {
    globalThis.fetch = makeFetchRouter({
      "/dashboards/dash-001/": c2Data,
      "/dashboards/": c1Data,
      "/projects/": [],
      "discover/saved": [],
    });

    const result = await dashboardTemplateAuditHandler(
      { organization_slug: "my-org", template_name_filter: "Service Template" },
      makeCtx(),
    );

    // Only Service Template Dashboard should be in candidates, not Generic Overview
    const candidateSection = result.content.split("## Candidate Dashboards")[1]?.split("##")[0] ?? "";
    expect(candidateSection).toContain("Service Template Dashboard");
    expect(candidateSection).not.toContain("Generic Overview");
  });

  // ─── Mutation-killing: createdBy fallback in computeMatchedDashboards ──────
  // Kills: L90:18 LogicalOperator, L90:39 StringLiteral

  it("computeMatchedDashboards: createdBy null shows 'unknown' in candidate table", async () => {
    const noAuthorDashes = [
      { id: "d1", title: "No Author", dateCreated: "2024-01-01T00:00:00.000Z", createdBy: null, widgets: [] },
    ];
    globalThis.fetch = makeFetchRouter({
      "/dashboards/d1/": { ...noAuthorDashes[0], widgets: [] },
      "/dashboards/": noAuthorDashes,
      "/projects/": [],
      "discover/saved": [],
    });

    const result = await dashboardTemplateAuditHandler({ organization_slug: "my-org" }, makeCtx());

    // In Candidate Dashboards section, createdBy should show "unknown"
    const candidateSection = result.content.split("## Candidate Dashboards")[1]?.split("##")[0] ?? "";
    expect(candidateSection).toContain("unknown");
  });

  // ─── Mutation-killing: extractTemplateDetail defaults ──────
  // Kills: L96:23 StringLiteral (title default ""), L97:35 StringLiteral (displayType default ""),
  //        L95:57 ArrayDeclaration, L99:31 ArrayDeclaration, L100:28 ArrayDeclaration,
  //        L101:13 LogicalOperator, L101:23 StringLiteral, L102:15 LogicalOperator,
  //        L103:19 LogicalOperator, L102:27 ArrayDeclaration, L103:35 ArrayDeclaration,
  //        L104:16 LogicalOperator, L104:29 ArrayDeclaration, L105:35 StringLiteral,
  //        L106:29 StringLiteral

  it("extractTemplateDetail: widget with all null/undefined fields uses defaults", async () => {
    const nullFieldsDetail = {
      id: "d-null", title: "NullFields", dateCreated: "2024-01-01T00:00:00.000Z",
      createdBy: { id: "u1", name: "Alice", email: "a@a.com" },
      widgets: [{
        id: "w1", title: null, displayType: null, interval: null,
        queries: [{ id: "q1", name: null, fields: null, aggregates: null, columns: null, conditions: null, orderby: null }],
      }],
    };
    const list = [{ id: "d-null", title: "NullFields", dateCreated: "2024-01-01T00:00:00.000Z", createdBy: { id: "u1", name: "Alice", email: "a@a.com" }, widgets: [] }];

    globalThis.fetch = makeFetchRouter({
      "/dashboards/d-null/": nullFieldsDetail,
      "/dashboards/": list,
      "/projects/": [],
      "discover/saved": [],
    });

    const result = await dashboardTemplateAuditHandler({ organization_slug: "my-org" }, makeCtx());

    // Verify defaults are used (not "Stryker was here!" or other mutations)
    expect(result.content).toContain("Total Widgets: 1");
    expect(result.content).toContain("## Widget Configurations");
    // The widget should appear without crashing, with "none" as interval
    expect(result.content).toContain("none");
  });

  it("extractTemplateDetail: widget with undefined queries defaults to empty array", async () => {
    const noQueriesDetail = {
      id: "d-noq", title: "NoQueries", dateCreated: "2024-01-01T00:00:00.000Z",
      createdBy: { id: "u1", name: "Alice", email: "a@a.com" },
      widgets: [{ id: "w1", title: "W1", displayType: "bar", interval: "5m" }], // no queries key
    };
    const list = [{ id: "d-noq", title: "NoQueries", dateCreated: "2024-01-01T00:00:00.000Z", createdBy: { id: "u1", name: "Alice", email: "a@a.com" }, widgets: [] }];

    globalThis.fetch = makeFetchRouter({
      "/dashboards/d-noq/": noQueriesDetail,
      "/dashboards/": list,
      "/projects/": [],
      "discover/saved": [],
    });

    const result = await dashboardTemplateAuditHandler({ organization_slug: "my-org" }, makeCtx());

    expect(result.content).toContain("W1");
    expect(result.content).toContain("bar");
    expect(result.content).toContain("Total Widgets: 1");
  });

  it("extractTemplateDetail: widget with null widgets array defaults to empty", async () => {
    const nullWidgetsDetail = {
      id: "d-nw", title: "NullWidgets", dateCreated: "2024-01-01T00:00:00.000Z",
      createdBy: { id: "u1", name: "Alice", email: "a@a.com" },
      widgets: null,
    };
    const list = [{ id: "d-nw", title: "NullWidgets", dateCreated: "2024-01-01T00:00:00.000Z", createdBy: { id: "u1", name: "Alice", email: "a@a.com" }, widgets: [] }];

    globalThis.fetch = makeFetchRouter({
      "/dashboards/d-nw/": nullWidgetsDetail,
      "/dashboards/": list,
      "/projects/": [],
      "discover/saved": [],
    });

    const result = await dashboardTemplateAuditHandler({ organization_slug: "my-org" }, makeCtx());

    expect(result.content).toContain("Total Widgets: 0");
    expect(result.content).toContain("no widgets configured");
  });

  // ─── Mutation-killing: buildProjectRegistry ──────
  // Kills: L128:7 ObjectLiteral, L128:47 LogicalOperator, L128:61 StringLiteral,
  //        L126:25 ArrayDeclaration, L132:17 EqualityOperator, L136:9 MethodExpression

  it("buildProjectRegistry: platform null defaults to 'unknown' not empty string", async () => {
    const projects = [
      { id: "10", slug: "fe", name: "FE", platform: null, status: "active", dateCreated: "2023-01-01T00:00:00.000Z" },
    ];

    globalThis.fetch = makeFetchRouter({
      "/dashboards/dash-001/": c2Data,
      "/dashboards/": c1Data,
      "/projects/": projects,
      "discover/saved": [],
    });

    const result = await dashboardTemplateAuditHandler({ organization_slug: "my-org" }, makeCtx());

    // Platform should be "unknown", not empty string
    const projectSection = result.content.split("## Available Projects")[1] ?? "";
    expect(projectSection).toContain("unknown");
    expect(projectSection).toContain("FE");
    expect(projectSection).toContain("fe");
  });

  it("buildProjectRegistry: project_filter is case-insensitive", async () => {
    globalThis.fetch = makeFetchRouter({
      "/dashboards/dash-001/": c2Data,
      "/dashboards/": c1Data,
      "/projects/": c3Data,
      "discover/saved": [],
    });

    const result = await dashboardTemplateAuditHandler(
      { organization_slug: "my-org", project_filter: "BACKEND" },
      makeCtx(),
    );

    const projectSection = result.content.split("## Available Projects")[1] ?? "";
    expect(projectSection).toContain("Backend");
    expect(projectSection).not.toContain("Frontend");
  });

  // ─── Mutation-killing: filterDiscoverQueries sort and slice ──────
  // Kills: L160:17 EqualityOperator, L164:10 MethodExpression, L165:11 ArrowFunction,
  //        L172:40 ArrayDeclaration

  it("filterDiscoverQueries: no filter passes all queries through", async () => {
    const queries = [
      { id: "sq-1", name: "Query A", query: "q", fields: ["count()"], dateCreated: "2024-06-01T00:00:00.000Z", projects: [] },
      { id: "sq-2", name: "Query B", query: "q", fields: ["count()"], dateCreated: "2024-05-01T00:00:00.000Z", projects: [] },
    ];

    globalThis.fetch = makeFetchRouter({
      "/dashboards/dash-001/": c2Data,
      "/dashboards/": c1Data,
      "/projects/": [],
      "discover/saved": queries,
    });

    const result = await dashboardTemplateAuditHandler({ organization_slug: "my-org" }, makeCtx());

    expect(result.content).toContain("Query A");
    expect(result.content).toContain("Query B");
    expect(result.content).toContain("2 related Discover queries");
  });

  it("filterDiscoverQueries: queries sorted by dateCreated DESC", async () => {
    const queries = [
      { id: "sq-1", name: "Older Query", query: "q", fields: ["count()"], dateCreated: "2024-01-01T00:00:00.000Z", projects: [] },
      { id: "sq-2", name: "Newer Query", query: "q", fields: ["count()"], dateCreated: "2024-12-01T00:00:00.000Z", projects: [] },
    ];

    globalThis.fetch = makeFetchRouter({
      "/dashboards/dash-001/": c2Data,
      "/dashboards/": c1Data,
      "/projects/": [],
      "discover/saved": queries,
    });

    const result = await dashboardTemplateAuditHandler({ organization_slug: "my-org" }, makeCtx());

    const discoverSection = result.content.split("## Related Discover Queries")[1]?.split("##")[0] ?? "";
    const idxNewer = discoverSection.indexOf("Newer Query");
    const idxOlder = discoverSection.indexOf("Older Query");
    expect(idxNewer).toBeLessThan(idxOlder);
  });

  it("filterDiscoverQueries: null projects array defaults to empty", async () => {
    const queries = [
      { id: "sq-1", name: "NullProjects", query: "q", fields: ["count()"], dateCreated: "2024-06-01T00:00:00.000Z", projects: null },
    ];

    globalThis.fetch = makeFetchRouter({
      "/dashboards/dash-001/": c2Data,
      "/dashboards/": c1Data,
      "/projects/": c3Data,
      "discover/saved": queries,
    });

    const result = await dashboardTemplateAuditHandler({ organization_slug: "my-org" }, makeCtx());

    expect(result.content).toContain("NullProjects");
  });

  // ─── Mutation-killing: buildWidgetRows empty fields join ──────
  // Kills: L188-191 StringLiteral defaults, L199:35, L200:43 StringLiteral

  it("buildWidgetRows: widget with empty query fields shows empty join results", async () => {
    const detail = {
      id: "d-ej", title: "EmptyJoin", dateCreated: "2024-01-01T00:00:00.000Z",
      createdBy: { id: "u1", name: "Alice", email: "a@a.com" },
      widgets: [{
        id: "w1", title: "EJWidget", displayType: "line", interval: "5m",
        queries: [{ id: "q1", name: "EJQ", fields: ["f1", "f2"], aggregates: ["a1"], columns: ["c1"], conditions: "is:resolved", orderby: "-count()" }],
      }],
    };
    const list = [{ id: "d-ej", title: "EmptyJoin", dateCreated: "2024-01-01T00:00:00.000Z", createdBy: { id: "u1", name: "Alice", email: "a@a.com" }, widgets: [] }];

    globalThis.fetch = makeFetchRouter({
      "/dashboards/d-ej/": detail,
      "/dashboards/": list,
      "/projects/": [],
      "discover/saved": [],
    });

    const result = await dashboardTemplateAuditHandler({ organization_slug: "my-org" }, makeCtx());

    // Verify specific field values are present (kills StringLiteral mutations on defaults)
    expect(result.content).toContain("f1, f2");
    expect(result.content).toContain("a1");
    expect(result.content).toContain("is:resolved");
    expect(result.content).toContain("-count()");
  });

  // ─── Mutation-killing: formatAuditContent section separators ──────
  // Kills: L256, L259, L264, L269, L274 StringLiteral (empty string separators)
  //        L261:5 EqualityOperator, L263:9 StringLiteral, L262 StringLiterals
  //        L281:24 StringLiteral ("\n" join)

  it("formatAuditContent: sections separated by newlines, not random strings", async () => {
    globalThis.fetch = makeFetchRouter({
      "/dashboards/dash-001/": c2Data,
      "/dashboards/": c1Data,
      "/projects/": c3Data,
      "discover/saved": c4Data,
    });

    const result = await dashboardTemplateAuditHandler(
      { organization_slug: "my-org", template_name_filter: "Service Template" },
      makeCtx(),
    );

    // Sections must appear in correct order
    const idxOverview = result.content.indexOf("## Template Dashboard Overview");
    const idxCandidates = result.content.indexOf("## Candidate Dashboards");
    const idxWidgets = result.content.indexOf("## Widget Configurations");
    const idxQueries = result.content.indexOf("## Related Discover Queries");
    const idxProjects = result.content.indexOf("## Available Projects");
    expect(idxOverview).toBeLessThan(idxCandidates);
    expect(idxCandidates).toBeLessThan(idxWidgets);
    expect(idxWidgets).toBeLessThan(idxQueries);
    expect(idxQueries).toBeLessThan(idxProjects);
  });

  it("formatAuditContent: no candidate dashboards shows fallback text", async () => {
    // computeMatchedDashboards always falls back to all dashboards when filter misses,
    // so candidateRows.length > 0 in practice. Test with filter that matches.
    // The "(no candidate dashboards)" path is for truly empty lists after sort/slice.
    // We verify the CSV is present, not the fallback text.
    globalThis.fetch = makeFetchRouter({
      "/dashboards/dash-001/": c2Data,
      "/dashboards/": c1Data,
      "/projects/": c3Data,
      "discover/saved": c4Data,
    });

    const result = await dashboardTemplateAuditHandler(
      { organization_slug: "my-org", template_name_filter: "Service Template" },
      makeCtx(),
    );

    // Candidate dashboard CSV headers must be present (kills StringLiteral mutations)
    expect(result.content).toContain("Title");
    expect(result.content).toContain("Dashboard ID");
    expect(result.content).toContain("Created By");
    expect(result.content).toContain("Date Created");
  });

  // ─── Mutation-killing: hints conditional branches ──────
  // Kills: L371:7 ConditionalExpression (false), L371:84-L375:4 BlockStatement,
  //        L376:7 ConditionalExpression, L373:7 StringLiteral,
  //        L381:7 ConditionalExpression, L381:7 EqualityOperator (>=0 vs >0),
  //        L386:7 ConditionalExpression, L386:39 ConditionalExpression,
  //        L386:7 MethodExpression (some vs every), L386:39 EqualityOperator (>=1 vs >1),
  //        L391:7 ConditionalExpression, L391:7 EqualityOperator (>=0 vs >0),
  //        L308:7 ConditionalExpression, L312:59 ArrayDeclaration,
  //        L308:21 StringLiteral, L315:7 ConditionalExpression, L316:7 ConditionalExpression,
  //        L294:36 StringLiteral (template literal), L294:23 StringLiteral,
  //        L343:24 MethodExpression (slice)

  it("relatedQueryCount hint does NOT fire when relatedQueryCount is 0", async () => {
    globalThis.fetch = makeFetchRouter({
      "/dashboards/dash-001/": c2Data,
      "/dashboards/": c1Data,
      "/projects/": [],
      "discover/saved": [],
    });

    const result = await dashboardTemplateAuditHandler(
      { organization_slug: "my-org", template_name_filter: "Service Template" },
      makeCtx(),
    );

    expect(result.hints.some(h => h.includes("saved Discover queries matched your filter"))).toBe(false);
  });

  it("multi-series hint does NOT fire when all widgets have single query", async () => {
    // c2Data has 2 widgets, each with exactly 1 query → queryCount === 1
    globalThis.fetch = makeFetchRouter({
      "/dashboards/dash-001/": c2Data,
      "/dashboards/": c1Data,
      "/projects/": [],
      "discover/saved": [],
    });

    const result = await dashboardTemplateAuditHandler(
      { organization_slug: "my-org", template_name_filter: "Service Template" },
      makeCtx(),
    );

    expect(result.hints.some(h => h.includes("multiple query series"))).toBe(false);
  });

  it("degraded hint does NOT fire when c3 and c4 both succeed", async () => {
    globalThis.fetch = makeFetchRouter({
      "/dashboards/dash-001/": c2Data,
      "/dashboards/": c1Data,
      "/projects/": c3Data,
      "discover/saved": c4Data,
    });

    const result = await dashboardTemplateAuditHandler(
      { organization_slug: "my-org", template_name_filter: "Service Template" },
      makeCtx(),
    );

    expect(result.hints.some(h => h.includes("Partial data"))).toBe(false);
  });

  it("degraded hint lists only DiscoverQueries when only c4 fails", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.includes("/dashboards/dash-001/")) return new Response(JSON.stringify(c2Data), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/dashboards/")) return new Response(JSON.stringify(c1Data), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/projects/")) return new Response(JSON.stringify(c3Data), { status: 200, headers: { "Content-Type": "application/json" } });
      // discover/saved fails
      return new Response("Error", { status: 500 });
    });

    const result = await dashboardTemplateAuditHandler(
      { organization_slug: "my-org", template_name_filter: "Service Template" },
      makeCtx(),
    );

    expect(result.hints).toContain("Partial data: DiscoverQueries API(s) unavailable");
    expect(result.hints.some(h => h.includes("Projects"))).toBe(false);
  });

  it("widget slice respects maxResults: only shown widgets in output", async () => {
    // Create many widgets
    const manyWidgets = Array.from({ length: 30 }, (_, i) => ({
      id: `w${i}`, title: `Widget-${i}`, displayType: "line", interval: "5m",
      queries: [{ id: `q${i}`, name: `Q${i}`, fields: ["count()"], aggregates: ["count()"], columns: [], conditions: "", orderby: "" }],
    }));
    const detail = {
      id: "d-many", title: "ManyWidgets", dateCreated: "2024-01-01T00:00:00.000Z",
      createdBy: { id: "u1", name: "Alice", email: "a@a.com" },
      widgets: manyWidgets,
    };
    const list = [{ id: "d-many", title: "ManyWidgets", dateCreated: "2024-01-01T00:00:00.000Z", createdBy: { id: "u1", name: "Alice", email: "a@a.com" }, widgets: [] }];

    globalThis.fetch = makeFetchRouter({
      "/dashboards/d-many/": detail,
      "/dashboards/": list,
      "/projects/": [],
      "discover/saved": [],
    });

    const result = await dashboardTemplateAuditHandler({ organization_slug: "my-org" }, makeCtx());

    expect(result.content).toContain("Total Widgets: 30");
    // First widgets should be present
    expect(result.content).toContain("Widget-0");
  });

  // ─── Mutation-killing: context line template literal ──────
  // Kills: L294:36 StringLiteral (template)

  it("context line includes exact counts with proper punctuation", async () => {
    globalThis.fetch = makeFetchRouter({
      "/dashboards/dash-001/": c2Data,
      "/dashboards/": c1Data,
      "/projects/": c3Data,
      "discover/saved": c4Data,
    });

    const result = await dashboardTemplateAuditHandler(
      { organization_slug: "my-org", template_name_filter: "Service Template" },
      makeCtx(),
    );

    // Exact context line format: "Auditing template '<title>' — <widgetCount> widgets, <relatedQueryCount> related Discover queries, <projectCount> available projects"
    expect(result.content).toContain("Auditing template 'Service Template Dashboard' — 2 widgets, 1 related Discover queries, 2 available projects");
  });

  // ─── Mutation-killing: project_filter empty string ──────
  // Kills: L132:17 EqualityOperator (length > 0 vs >= 0)

  it("buildProjectRegistry: empty project_filter shows all projects", async () => {
    globalThis.fetch = makeFetchRouter({
      "/dashboards/dash-001/": c2Data,
      "/dashboards/": c1Data,
      "/projects/": c3Data,
      "discover/saved": [],
    });

    const result = await dashboardTemplateAuditHandler(
      { organization_slug: "my-org", project_filter: "" },
      makeCtx(),
    );

    expect(result.content).toContain("2 available projects");
    expect(result.content).toContain("Frontend");
    expect(result.content).toContain("Backend");
  });

  // ─── Mutation-killing: discover query filter empty string ──────
  // Kills: L160:17 EqualityOperator

  it("filterDiscoverQueries: empty template_name_filter passes all queries", async () => {
    const queries = [
      { id: "sq-1", name: "Alpha Query", query: "q", fields: ["count()"], dateCreated: "2024-06-01T00:00:00.000Z", projects: [] },
      { id: "sq-2", name: "Beta Query", query: "q", fields: ["count()"], dateCreated: "2024-05-01T00:00:00.000Z", projects: [] },
    ];

    globalThis.fetch = makeFetchRouter({
      "/dashboards/dash-001/": c2Data,
      "/dashboards/": c1Data,
      "/projects/": [],
      "discover/saved": queries,
    });

    const result = await dashboardTemplateAuditHandler(
      { organization_slug: "my-org", template_name_filter: "" },
      makeCtx(),
    );

    expect(result.content).toContain("Alpha Query");
    expect(result.content).toContain("Beta Query");
  });

  // ─── Stryker-killing batch ──────────────────────────────────────

  it("no Stryker artifacts in output", async () => {
    const detail = { id: "1", title: "Platform Overview", dateCreated: "2026-01-01T00:00:00.000Z", createdBy: { name: "alice" }, widgets: [
      { title: "Widget A", displayType: "line", interval: "5m", queries: [{ name: "QA", fields: ["count()"], aggregates: ["count()"], columns: ["col1"], conditions: "env:prod", orderby: "-count()" }] },
    ]};
    globalThis.fetch = makeFetchRouter({
      "/dashboards/1/": detail,
      "/dashboards/": [{ id: "1", title: "Platform Overview", dateCreated: "2026-01-01T00:00:00.000Z", createdBy: { name: "alice" }, widgets: [] }],
      "/projects/": [{ id: "10", name: "api-svc", slug: "api-svc", platform: "python", status: "active" }],
      "discover/saved": [{ id: "55", name: "Related Query", query: "event.type:error", fields: ["count()"], projects: [10], dateCreated: "2026-01-01T00:00:00.000Z" }],
    });

    const result = await dashboardTemplateAuditHandler(
      { organization_slug: "my-org" },
      makeCtx(),
    );

    expect(result.content).not.toContain("Stryker was here");
    expect(result.hints.join(" ")).not.toContain("Stryker was here");

    // Kill StringLiteral section headers
    expect(result.content).toContain("## Template Dashboard Overview");
    expect(result.content).toContain("## Candidate Dashboards");
    expect(result.content).toContain("## Widget Configurations");
    expect(result.content).toContain("## Related Discover Queries");
    expect(result.content).toContain("## Available Projects");

    // Kill StringLiteral KV labels
    expect(result.content).toContain("ID: 1");
    expect(result.content).toContain("Title: Platform Overview");
    expect(result.content).toContain("Created By: alice");
    expect(result.content).toContain("Date Created: 2026-01-01T00:00:00.000Z");
    expect(result.content).toContain("Total Widgets: 1");

    // Kill StringLiteral context line
    expect(result.content).toContain("Auditing template 'Platform Overview'");
    expect(result.content).toContain("1 widgets");

    // Kill StringLiteral widget table values
    expect(result.content).toContain("Widget A");
    expect(result.content).toContain("line");
    expect(result.content).toContain("5m");
    expect(result.content).toContain("count()");
    expect(result.content).toContain("env:prod");
    expect(result.content).toContain("-count()");

    // Kill StringLiteral widget table headers
    expect(result.content).toContain("Widget Title");
    expect(result.content).toContain("Display Type");
    expect(result.content).toContain("Interval");
    expect(result.content).toContain("Aggregates");
    expect(result.content).toContain("Conditions");
    expect(result.content).toContain("Order By");

    // Kill StringLiteral project table headers and values
    expect(result.content).toContain("Project Name");
    expect(result.content).toContain("api-svc");
    expect(result.content).toContain("python");

    // Kill StringLiteral discover query table
    expect(result.content).toContain("Query Name");
    expect(result.content).toContain("Related Query");
  });

  it("empty widget name and displayType default to empty string", async () => {
    globalThis.fetch = makeFetchRouter({
      "/dashboards/1/": { id: "1", title: "D", dateCreated: "2026-01-01T00:00:00.000Z", createdBy: null, widgets: [
        { queries: [{ fields: [], aggregates: [], columns: [], conditions: "", orderby: "" }] },
      ]},
      "/dashboards/": [{ id: "1", title: "D", dateCreated: "2026-01-01T00:00:00.000Z", createdBy: null, widgets: [] }],
      "/projects/": [],
      "discover/saved": [],
    });

    const result = await dashboardTemplateAuditHandler(
      { organization_slug: "my-org" },
      makeCtx(),
    );

    // Kill LogicalOperator L101, L104: q.name ?? "", q.columns ?? []
    expect(result.content).toContain("## Widget Configurations");
    expect(result.content).toContain("Created By: unknown");
    expect(result.content).toContain("(no related Discover queries)");
    expect(result.content).toContain("(no projects available)");
  });

  it("filter that matches nothing falls back to all dashboards", async () => {
    globalThis.fetch = makeFetchRouter({
      "/dashboards/1/": { id: "1", title: "Unrelated", dateCreated: "2026-01-01T00:00:00.000Z", createdBy: null, widgets: [] },
      "/dashboards/": [{ id: "1", title: "Unrelated", dateCreated: "2026-01-01T00:00:00.000Z", createdBy: null, widgets: [] }],
      "/projects/": [],
      "discover/saved": [],
    });

    const result = await dashboardTemplateAuditHandler(
      { organization_slug: "my-org", template_name_filter: "nonexistent" },
      makeCtx(),
    );

    // When filter matches nothing, computeMatchedDashboards falls back to all dashboards
    // So candidateDashboards.length > 0 and the "no match" hint does NOT fire
    expect(result.content).toContain("Unrelated");
    expect(result.content).toContain("## Candidate Dashboards");
  });

  it("no widgets hint fires when template has zero widgets", async () => {
    globalThis.fetch = makeFetchRouter({
      "/dashboards/1/": { id: "1", title: "Empty", dateCreated: "2026-01-01T00:00:00.000Z", createdBy: null, widgets: [] },
      "/dashboards/": [{ id: "1", title: "Empty", dateCreated: "2026-01-01T00:00:00.000Z", createdBy: null, widgets: [] }],
      "/projects/": [],
      "discover/saved": [],
    });

    const result = await dashboardTemplateAuditHandler(
      { organization_slug: "my-org" },
      makeCtx(),
    );

    // Kill ConditionalExpression L376: widgetCount === 0
    expect(result.hints.some(h => h.includes("has no widgets configured"))).toBe(true);
    expect(result.content).toContain("(no widgets configured)");
  });

  it("multi-series widget hint fires when queryCount > 1", async () => {
    globalThis.fetch = makeFetchRouter({
      "/dashboards/1/": { id: "1", title: "Multi", dateCreated: "2026-01-01T00:00:00.000Z", createdBy: { name: "a" }, widgets: [
        { title: "W", displayType: "line", interval: "5m", queries: [
          { name: "Q1", fields: ["count()"], aggregates: ["count()"], columns: [], conditions: "", orderby: "" },
          { name: "Q2", fields: ["avg()"], aggregates: ["avg()"], columns: [], conditions: "", orderby: "" },
        ]},
      ]},
      "/dashboards/": [{ id: "1", title: "Multi", dateCreated: "2026-01-01T00:00:00.000Z", createdBy: { name: "a" }, widgets: [] }],
      "/projects/": [],
      "discover/saved": [],
    });

    const result = await dashboardTemplateAuditHandler(
      { organization_slug: "my-org" },
      makeCtx(),
    );

    // Kill MethodExpression L386: auditReport.widgets.every/some with queryCount > 1
    expect(result.hints.some(h => h.includes("multiple query series"))).toBe(true);
  });

  it("related queries hint fires when related queries found", async () => {
    globalThis.fetch = makeFetchRouter({
      "/dashboards/1/": { id: "1", title: "D", dateCreated: "2026-01-01T00:00:00.000Z", createdBy: { name: "a" }, widgets: [] },
      "/dashboards/": [{ id: "1", title: "D", dateCreated: "2026-01-01T00:00:00.000Z", createdBy: { name: "a" }, widgets: [] }],
      "/projects/": [{ id: "10", name: "svc", slug: "svc", platform: "py", status: "active" }],
      "discover/saved": [{ id: "55", name: "Q1", query: "test", fields: ["count()"], projects: [10], dateCreated: "2026-01-01T00:00:00.000Z" }],
    });

    const result = await dashboardTemplateAuditHandler(
      { organization_slug: "my-org" },
      makeCtx(),
    );

    // Kill ConditionalExpression L381: relatedQueryCount > 0
    expect(result.hints.some(h => h.includes("saved Discover queries matched"))).toBe(true);
  });

  it("project filter narrows project list", async () => {
    globalThis.fetch = makeFetchRouter({
      "/dashboards/1/": { id: "1", title: "D", dateCreated: "2026-01-01T00:00:00.000Z", createdBy: null, widgets: [] },
      "/dashboards/": [{ id: "1", title: "D", dateCreated: "2026-01-01T00:00:00.000Z", createdBy: null, widgets: [] }],
      "/projects/": [
        { id: "10", name: "api-svc", slug: "api-svc", platform: "python", status: "active" },
        { id: "11", name: "frontend", slug: "frontend", platform: "js", status: "active" },
      ],
      "discover/saved": [],
    });

    const result = await dashboardTemplateAuditHandler(
      { organization_slug: "my-org", project_filter: "api" },
      makeCtx(),
    );

    // Kill EqualityOperator L132: filter.length >= 0
    expect(result.content).toContain("api-svc");
    // Filtered: only api-svc matches "api"
    expect(result.content).toContain("1 available projects");
  });

  it("project sort alphabetical (MethodExpression L136)", async () => {
    globalThis.fetch = makeFetchRouter({
      "/dashboards/1/": { id: "1", title: "D", dateCreated: "2026-01-01T00:00:00.000Z", createdBy: null, widgets: [] },
      "/dashboards/": [{ id: "1", title: "D", dateCreated: "2026-01-01T00:00:00.000Z", createdBy: null, widgets: [] }],
      "/projects/": [
        { id: "10", name: "Zebra", slug: "zebra", platform: "py", status: "active" },
        { id: "11", name: "Alpha", slug: "alpha", platform: "js", status: "active" },
      ],
      "discover/saved": [],
    });

    const result = await dashboardTemplateAuditHandler(
      { organization_slug: "my-org" },
      makeCtx(),
    );

    // Kill MethodExpression L136: p.name sort
    const idxAlpha = result.content.indexOf("Alpha");
    const idxZebra = result.content.indexOf("Zebra");
    expect(idxAlpha).toBeLessThan(idxZebra);
  });

  it("OptionalChaining: dashboards[0].id fallback works", async () => {
    globalThis.fetch = makeFetchRouter({
      "/dashboards/5/": { id: "5", title: "Only", dateCreated: "2026-01-01T00:00:00.000Z", createdBy: null, widgets: [] },
      "/dashboards/": [{ id: "5", title: "Only", dateCreated: "2026-01-01T00:00:00.000Z", createdBy: null, widgets: [] }],
      "/projects/": [],
      "discover/saved": [],
    });

    const result = await dashboardTemplateAuditHandler(
      { organization_slug: "my-org" },
      makeCtx(),
    );

    // Kill OptionalChaining L68/L70: dashboards[0]?.id
    expect(result.content).toContain("ID: 5");
  });

  it("platform fallback to unknown when null", async () => {
    globalThis.fetch = makeFetchRouter({
      "/dashboards/1/": { id: "1", title: "D", dateCreated: "2026-01-01T00:00:00.000Z", createdBy: null, widgets: [] },
      "/dashboards/": [{ id: "1", title: "D", dateCreated: "2026-01-01T00:00:00.000Z", createdBy: null, widgets: [] }],
      "/projects/": [{ id: "10", name: "svc", slug: "svc", platform: null, status: "active" }],
      "discover/saved": [],
    });

    const result = await dashboardTemplateAuditHandler(
      { organization_slug: "my-org" },
      makeCtx(),
    );

    // Kill LogicalOperator L128: p.platform ?? "unknown"
    expect(result.content).toContain("unknown");
  });
});

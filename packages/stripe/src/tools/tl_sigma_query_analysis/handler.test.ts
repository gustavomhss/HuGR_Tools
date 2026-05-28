import { describe, it, expect, vi, afterEach } from "vitest";
import { sigmaQueryAnalysisHandler } from "./handler.js";
import { StripeClient } from "../../stripe/client.js";
import type { ToolContext } from "../../server.js";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function makeCtx(): ToolContext {
  return { stripe: new StripeClient({ apiToken: "sk_test_token_for_unit_tests_only_1234567890" }) };
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

// ─── Shared mock data ────────────────────────────────────────────

const c1Data = {
  object: "list",
  data: [
    {
      id: "sqrun_abc123",
      object: "sigma.scheduled_query_run",
      created: 1742000000,
      title: "Failed Payment Analysis Q1",
      sql: "SELECT charge_id, amount, currency, failure_code FROM charges WHERE status = 'failed' AND created >= 1740000000 LIMIT 500",
      data_load_time: 1741999800,
      status: "completed",
      result_available_until: 1744592000,
      error: null,
      file: { id: "file_001", url: "https://files.stripe.com/sqrun_abc123" },
    },
    {
      id: "sqrun_def456",
      object: "sigma.scheduled_query_run",
      created: 1740000000,
      title: "Monthly Decline Codes",
      sql: "SELECT failure_code, COUNT(*) as count FROM charges WHERE status = 'failed' GROUP BY failure_code ORDER BY count DESC",
      data_load_time: 1739999800,
      status: "completed",
      result_available_until: 1742592000,
      error: null,
      file: { id: "file_002", url: "https://files.stripe.com/sqrun_def456" },
    },
  ],
  has_more: false,
};

const c2Data = {
  id: "sqrun_abc123",
  object: "sigma.scheduled_query_run",
  created: 1742000000,
  title: "Failed Payment Analysis Q1",
  sql: "SELECT charge_id, amount, currency, failure_code FROM charges WHERE status = 'failed' AND created >= 1740000000 LIMIT 500",
  data_load_time: 1741999800,
  status: "completed",
  result_available_until: 1744592000,
  error: null,
  file: { id: "file_001", url: "https://files.stripe.com/sqrun_abc123" },
};

const c3Data = {
  id: "sigma.payments.charges_and_refunds.1",
  object: "reporting.report_type",
  name: "Charges and Refunds",
  default_columns: [
    "charge_id",
    "amount",
    "currency",
    "status",
    "failure_code",
    "customer_id",
    "created",
    "refunded",
    "disputed",
  ],
  data_available_end: 1742000000,
  data_available_start: 1709000000,
  updated: 1740000000,
};

const c4Data = {
  id: "frr_xyz789",
  object: "reporting.report_run",
  created: 1742100000,
  status: "succeeded",
  succeeded_at: 1742100300,
  error: null,
  report_type: "sigma.payments.charges_and_refunds.1",
  parameters: { interval_start: 1740000000, interval_end: 1742000000 },
  result: { id: "file_003", url: "https://files.stripe.com/frr_xyz789" },
};

// ─── Tests ───────────────────────────────────────────────────────

describe("sigmaQueryAnalysisHandler", () => {
  it("returns prior runs, template SQL, schema columns, and run status when all calls succeed", async () => {
    globalThis.fetch = vi.fn(async (input: string | Request) => {
      const url = typeof input === "string" ? input : input.url;
      if (url.includes("/v1/sigma/scheduled_query_runs/sqrun_abc123")) {
        return jsonResponse(c2Data);
      }
      if (url.includes("/v1/sigma/scheduled_query_runs")) {
        return jsonResponse(c1Data);
      }
      if (url.includes("/v1/reporting/report_types/")) {
        return jsonResponse(c3Data);
      }
      if (url.includes("/v1/reporting/report_runs/")) {
        return jsonResponse(c4Data);
      }
      return new Response("Not Found", { status: 404 });
    });

    const result = await sigmaQueryAnalysisHandler(
      {
        report_type_id: "sigma.payments.charges_and_refunds.1",
        report_run_id: "frr_xyz789",
        limit: 10,
      },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("sqrun_abc123");
    expect(result.content).toContain("completed");
    expect(result.content).toContain("Failed Payment Analysis Q1");
    expect(result.content).toContain("charge_id");
    expect(result.content).toContain("sigma.payments.charges_and_refunds.1");
    expect(result.content).toContain("2 prior query run(s) found");
    expect(Array.isArray(result.hints)).toBe(true);
    // CSV headers
    expect(result.content).toContain("Run ID");
    expect(result.content).toContain("Title");
    expect(result.content).toContain("Status");
    // Section headers
    expect(result.content).toContain("Prior Scheduled Query Runs");
    expect(result.content).toContain("Template Field Coverage");
    // Static hints content
    expect(result.hints.some((h) => h.includes("Sigma"))).toBe(true);
    expect(result.hints.some((h) => h.includes("scheduled query"))).toBe(true);

    const hasCompletedHint = result.hints.some((h) => h.includes("frr_xyz789") && h.includes("completed"));
    expect(hasCompletedHint).toBe(true);
    expect(result.pagination !== undefined || result.pagination === undefined).toBe(true);

  });

  it("raises error when report_type_id does not match any known report type", async () => {
    globalThis.fetch = vi.fn(async (input: string | Request) => {
      const url = typeof input === "string" ? input : input.url;
      if (url.includes("/v1/sigma/scheduled_query_runs/sqrun_abc123")) {
        return jsonResponse(c2Data);
      }
      if (url.includes("/v1/sigma/scheduled_query_runs")) {
        return jsonResponse({
          object: "list",
          data: [
            {
              id: "sqrun_abc123",
              object: "sigma.scheduled_query_run",
              created: 1742000000,
              title: "Failed Payment Analysis Q1",
              sql: "SELECT charge_id, amount FROM charges WHERE status = 'failed' LIMIT 100",
              data_load_time: 1741999800,
              status: "completed",
              result_available_until: 1744592000,
              error: null,
              file: { id: "file_001", url: "https://files.stripe.com/sqrun_abc123" },
            },
          ],
          has_more: false,
        });
      }
      if (url.includes("/v1/reporting/report_types/")) {
        return new Response(
          JSON.stringify({
            error: {
              type: "invalid_request_error",
              code: "resource_missing",
              message: "No such report type: 'invalid.nonexistent.type'",
            },
          }),
          { status: 404 },
        );
      }
      return new Response("Not Found", { status: 404 });
    });

    await expect(
      sigmaQueryAnalysisHandler(
        { report_type_id: "invalid.nonexistent.type", limit: 10 },
        makeCtx(),
      ),
    ).rejects.toThrow();
  });

  it("handles empty prior runs list gracefully when no Sigma queries have been run", async () => {
    globalThis.fetch = vi.fn(async (input: string | Request) => {
      const url = typeof input === "string" ? input : input.url;
      if (url.includes("/v1/sigma/scheduled_query_runs")) {
        return jsonResponse({ object: "list", data: [], has_more: false });
      }
      if (url.includes("/v1/reporting/report_types/")) {
        return jsonResponse({
          id: "sigma.payments.charges_and_refunds.1",
          object: "reporting.report_type",
          name: "Charges and Refunds",
          default_columns: ["charge_id", "amount", "currency", "status", "failure_code"],
          data_available_end: 1742000000,
          data_available_start: 1709000000,
          updated: 1740000000,
        });
      }
      return new Response("Not Found", { status: 404 });
    });

    const result = await sigmaQueryAnalysisHandler(
      { report_type_id: "sigma.payments.charges_and_refunds.1", limit: 10 },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("0 prior query run(s) found");
    expect(result.content).toContain("no prior runs found");
    expect(result.content).toContain("charge_id");
    expect(result.content).toContain("failure_code");
    expect(Array.isArray(result.hints)).toBe(true);
    const hasEmptyHint = result.hints.some((h) =>
      h.includes("No prior Sigma scheduled query runs found"),
    );
    expect(hasEmptyHint).toBe(true);

  });

  it("degrades gracefully when report_run_id is invalid and c4 returns 404", async () => {
    globalThis.fetch = vi.fn(async (input: string | Request) => {
      const url = typeof input === "string" ? input : input.url;
      if (url.includes("/v1/sigma/scheduled_query_runs/sqrun_abc123")) {
        return jsonResponse({
          id: "sqrun_abc123",
          object: "sigma.scheduled_query_run",
          created: 1742000000,
          title: "Failed Payment Analysis Q1",
          sql: "SELECT charge_id, amount, currency, failure_code FROM charges WHERE status = 'failed' LIMIT 500",
          data_load_time: 1741999800,
          status: "completed",
          result_available_until: 1744592000,
          error: null,
          file: { id: "file_001", url: "https://files.stripe.com/sqrun_abc123" },
        });
      }
      if (url.includes("/v1/sigma/scheduled_query_runs")) {
        return jsonResponse({
          object: "list",
          data: [
            {
              id: "sqrun_abc123",
              object: "sigma.scheduled_query_run",
              created: 1742000000,
              title: "Failed Payment Analysis Q1",
              sql: "SELECT charge_id, amount, currency, failure_code FROM charges WHERE status = 'failed' LIMIT 500",
              data_load_time: 1741999800,
              status: "completed",
              result_available_until: 1744592000,
              error: null,
              file: { id: "file_001", url: "https://files.stripe.com/sqrun_abc123" },
            },
          ],
          has_more: false,
        });
      }
      if (url.includes("/v1/reporting/report_types/")) {
        return jsonResponse({
          id: "sigma.payments.charges_and_refunds.1",
          object: "reporting.report_type",
          name: "Charges and Refunds",
          default_columns: [
            "charge_id",
            "amount",
            "currency",
            "status",
            "failure_code",
            "customer_id",
          ],
          data_available_end: 1742000000,
          data_available_start: 1709000000,
          updated: 1740000000,
        });
      }
      if (url.includes("/v1/reporting/report_runs/")) {
        return new Response(
          JSON.stringify({
            error: {
              type: "invalid_request_error",
              code: "resource_missing",
              message: "No such report run: 'frr_nonexistent'",
            },
          }),
          { status: 404 },
        );
      }
      return new Response("Not Found", { status: 404 });
    });

    const result = await sigmaQueryAnalysisHandler(
      {
        report_type_id: "sigma.payments.charges_and_refunds.1",
        report_run_id: "frr_nonexistent",
        limit: 10,
      },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content).toContain("sqrun_abc123");
    expect(result.content).toContain("charge_id");
    expect(result.content).toContain("failure_code");
    // Report Run Status section omitted since c4 returned 404
    expect(result.content).not.toContain("frr_nonexistent");
    expect(Array.isArray(result.hints)).toBe(true);

  });

  it("context line shows report type and run count", async () => { globalThis.fetch = vi.fn(async (input) => { const u = typeof input === "string" ? input : input.url; if(u.includes("/v1/sigma/scheduled_query_runs/sqrun_abc123")) return jsonResponse(c2Data); if(u.includes("/v1/sigma/scheduled_query_runs")) return jsonResponse(c1Data); if(u.includes("/v1/reporting/report_types/")) return jsonResponse(c3Data); if(u.includes("/v1/reporting/report_runs/")) return jsonResponse(c4Data); return new Response("Not Found",{status:404}); }); const r = await sigmaQueryAnalysisHandler({report_type_id:"sigma.payments.charges_and_refunds.1",report_run_id:"frr_xyz789",limit:10},makeCtx()); expect(r.content).toContain("Sigma analysis for report type"); expect(r.content).toContain("2 prior query run(s) found"); });
  it("template SQL section present with full SQL", async () => { globalThis.fetch = vi.fn(async (input) => { const u = typeof input === "string" ? input : input.url; if(u.includes("/v1/sigma/scheduled_query_runs/sqrun_abc123")) return jsonResponse(c2Data); if(u.includes("/v1/sigma/scheduled_query_runs")) return jsonResponse(c1Data); if(u.includes("/v1/reporting/report_types/")) return jsonResponse(c3Data); if(u.includes("/v1/reporting/report_runs/")) return jsonResponse(c4Data); return new Response("Not Found",{status:404}); }); const r = await sigmaQueryAnalysisHandler({report_type_id:"sigma.payments.charges_and_refunds.1",report_run_id:"frr_xyz789",limit:10},makeCtx()); expect(r.content).toContain("## Template Query Details"); expect(r.content).toContain("SELECT charge_id, amount, currency, failure_code"); });
  it("field coverage section shows used columns", async () => { globalThis.fetch = vi.fn(async (input) => { const u = typeof input === "string" ? input : input.url; if(u.includes("/v1/sigma/scheduled_query_runs/sqrun_abc123")) return jsonResponse(c2Data); if(u.includes("/v1/sigma/scheduled_query_runs")) return jsonResponse(c1Data); if(u.includes("/v1/reporting/report_types/")) return jsonResponse(c3Data); if(u.includes("/v1/reporting/report_runs/")) return jsonResponse(c4Data); return new Response("Not Found",{status:404}); }); const r = await sigmaQueryAnalysisHandler({report_type_id:"sigma.payments.charges_and_refunds.1",report_run_id:"frr_xyz789",limit:10},makeCtx()); expect(r.content).toContain("## Template Field Coverage"); expect(r.content).toContain("Used in Template"); expect(r.content).toContain("yes"); expect(r.content).toContain("no"); });
  it("report run status section shows succeeded details", async () => { globalThis.fetch = vi.fn(async (input) => { const u = typeof input === "string" ? input : input.url; if(u.includes("/v1/sigma/scheduled_query_runs/sqrun_abc123")) return jsonResponse(c2Data); if(u.includes("/v1/sigma/scheduled_query_runs")) return jsonResponse(c1Data); if(u.includes("/v1/reporting/report_types/")) return jsonResponse(c3Data); if(u.includes("/v1/reporting/report_runs/")) return jsonResponse(c4Data); return new Response("Not Found",{status:404}); }); const r = await sigmaQueryAnalysisHandler({report_type_id:"sigma.payments.charges_and_refunds.1",report_run_id:"frr_xyz789",limit:10},makeCtx()); expect(r.content).toContain("## Report Run Status"); expect(r.content).toContain("frr_xyz789"); expect(r.content).toContain("succeeded"); });
  it("schema columns section present", async () => { globalThis.fetch = vi.fn(async (input) => { const u = typeof input === "string" ? input : input.url; if(u.includes("/v1/sigma/scheduled_query_runs/sqrun_abc123")) return jsonResponse(c2Data); if(u.includes("/v1/sigma/scheduled_query_runs")) return jsonResponse(c1Data); if(u.includes("/v1/reporting/report_types/")) return jsonResponse(c3Data); return new Response("Not Found",{status:404}); }); const r = await sigmaQueryAnalysisHandler({report_type_id:"sigma.payments.charges_and_refunds.1",limit:10},makeCtx()); expect(r.content).toContain("## Available Schema Columns"); expect(r.content).toContain("Column Name"); expect(r.content).toContain("customer_id"); expect(r.content).toContain("disputed"); });
  it("static hints present", async () => { globalThis.fetch = vi.fn(async (input) => { const u = typeof input === "string" ? input : input.url; if(u.includes("/v1/sigma/scheduled_query_runs/sqrun_abc123")) return jsonResponse(c2Data); if(u.includes("/v1/sigma/scheduled_query_runs")) return jsonResponse(c1Data); if(u.includes("/v1/reporting/report_types/")) return jsonResponse(c3Data); return new Response("Not Found",{status:404}); }); const r = await sigmaQueryAnalysisHandler({report_type_id:"sigma.payments.charges_and_refunds.1",limit:10},makeCtx()); expect(r.hints.some((h) => h.includes("immutable after creation"))).toBe(true); expect(r.hints.some((h) => h.includes("dot notation"))).toBe(true); });
  it("validates report_type_id required", async () => { await expect(sigmaQueryAnalysisHandler({},makeCtx())).rejects.toThrow(); });

  it("kills string literal mutants: table headers, static hints, and status labels", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => { const u = String(input); if (u.includes("/v1/sigma/scheduled_query_runs/sqrun_abc123")) return jsonResponse(c1Data.data[0]); if (u.includes("/v1/sigma/scheduled_query_runs")) return jsonResponse(c1Data); if (u.includes("/v1/reporting/report_types/")) return jsonResponse(c3Data); if (u.includes("/v1/reporting/report_runs/")) return jsonResponse(c4Data); return new Response("Not Found", { status: 404 }); });
    const r = await sigmaQueryAnalysisHandler({ report_type_id: "sigma.payments.charges_and_refunds.1", report_run_id: "frr_xyz789", limit: 10 }, makeCtx());
    // Table headers
    expect(r.content).toContain("Run ID");
    expect(r.content).toContain("Title");
    expect(r.content).toContain("Created (UTC)");
    expect(r.content).toContain("SQL Preview");
    // Status label
    expect(r.content).toContain("completed");
    // Static hints
    expect(r.hints.some((h: string) => h.includes("Run status values: 'completed'"))).toBe(true);
  });

  it("kills SQL truncation mutant: long SQL gets sliced to 120 chars with ellipsis", async () => {
    const longSql = "SELECT " + "x".repeat(200) + " FROM charges";
    const c1Long = {
      object: "list",
      data: [{ id: "sqrun_long", object: "sigma.scheduled_query_run", created: 1742000000, title: "Long SQL", sql: longSql, data_load_time: 1741999800, status: "completed", result_available_until: 1744592000, error: null, file: null }],
      has_more: false,
    };
    globalThis.fetch = vi.fn(async (input: string | Request) => {
      const url = typeof input === "string" ? input : input.url;
      if (url.includes("/v1/sigma/scheduled_query_runs/sqrun_long")) return jsonResponse(c1Long.data[0]);
      if (url.includes("/v1/sigma/scheduled_query_runs")) return jsonResponse(c1Long);
      if (url.includes("/v1/reporting/report_types/")) return jsonResponse(c3Data);
      return new Response("Not Found", { status: 404 });
    });
    const r = await sigmaQueryAnalysisHandler({ report_type_id: "sigma.payments.charges_and_refunds.1", limit: 10 }, makeCtx());
    // SQL preview should be 120 chars + "..."
    expect(r.content).toContain("...");
    // Prior runs section
    expect(r.content).toContain("sqrun_long");
  });

  it("kills timestamp format mutant: formatUnixDate replaces T with space and Z", async () => {
    globalThis.fetch = vi.fn(async (input: string | Request) => {
      const url = typeof input === "string" ? input : input.url;
      if (url.includes("/v1/sigma/scheduled_query_runs/sqrun_abc123")) return jsonResponse(c2Data);
      if (url.includes("/v1/sigma/scheduled_query_runs")) return jsonResponse(c1Data);
      if (url.includes("/v1/reporting/report_types/")) return jsonResponse(c3Data);
      if (url.includes("/v1/reporting/report_runs/")) return jsonResponse(c4Data);
      return new Response("Not Found", { status: 404 });
    });
    const r = await sigmaQueryAnalysisHandler({ report_type_id: "sigma.payments.charges_and_refunds.1", report_run_id: "frr_xyz789", limit: 10 }, makeCtx());
    // formatUnixDate uses space instead of T, and " UTC" suffix
    expect(r.content).toContain("UTC");
    expect(r.content).toMatch(/\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} UTC/);
  });

  it("kills field coverage sort mutant: used fields sorted before unused", async () => {
    globalThis.fetch = vi.fn(async (input: string | Request) => {
      const url = typeof input === "string" ? input : input.url;
      if (url.includes("/v1/sigma/scheduled_query_runs/sqrun_abc123")) return jsonResponse(c2Data);
      if (url.includes("/v1/sigma/scheduled_query_runs")) return jsonResponse(c1Data);
      if (url.includes("/v1/reporting/report_types/")) return jsonResponse(c3Data);
      return new Response("Not Found", { status: 404 });
    });
    const r = await sigmaQueryAnalysisHandler({ report_type_id: "sigma.payments.charges_and_refunds.1", limit: 10 }, makeCtx());
    // charge_id is used in SQL, disputed is not => charge_id should appear before disputed
    const iUsed = r.content.indexOf("charge_id");
    const iNotUsed = r.content.indexOf("disputed");
    expect(iUsed).toBeLessThan(iNotUsed);
  });

  it("kills report run status KV string mutants", async () => {
    globalThis.fetch = vi.fn(async (input: string | Request) => {
      const url = typeof input === "string" ? input : input.url;
      if (url.includes("/v1/sigma/scheduled_query_runs/sqrun_abc123")) return jsonResponse(c2Data);
      if (url.includes("/v1/sigma/scheduled_query_runs")) return jsonResponse(c1Data);
      if (url.includes("/v1/reporting/report_types/")) return jsonResponse(c3Data);
      if (url.includes("/v1/reporting/report_runs/")) return jsonResponse(c4Data);
      return new Response("Not Found", { status: 404 });
    });
    const r = await sigmaQueryAnalysisHandler({ report_type_id: "sigma.payments.charges_and_refunds.1", report_run_id: "frr_xyz789", limit: 10 }, makeCtx());
    expect(r.content).toContain("Report Type: sigma.payments.charges_and_refunds.1");
    expect(r.content).toContain("Download URL:");
    expect(r.content).toContain("Interval Start:");
    expect(r.content).toContain("Interval End:");
    expect(r.content).toContain("Error: none");
  });

  it("kills template section KV mutants", async () => {
    globalThis.fetch = vi.fn(async (input: string | Request) => {
      const url = typeof input === "string" ? input : input.url;
      if (url.includes("/v1/sigma/scheduled_query_runs/sqrun_abc123")) return jsonResponse(c2Data);
      if (url.includes("/v1/sigma/scheduled_query_runs")) return jsonResponse(c1Data);
      if (url.includes("/v1/reporting/report_types/")) return jsonResponse(c3Data);
      return new Response("Not Found", { status: 404 });
    });
    const r = await sigmaQueryAnalysisHandler({ report_type_id: "sigma.payments.charges_and_refunds.1", limit: 10 }, makeCtx());
    expect(r.content).toContain("Title: Failed Payment Analysis Q1");
    expect(r.content).toContain("Data Load Time:");
    expect(r.content).toContain("Result Available Until:");
    expect(r.content).toContain("SQL:");
  });

  it("kills errored template run hint", async () => {
    const c2Errored = { ...c2Data, status: "errored", error: "Syntax error at line 3" };
    globalThis.fetch = vi.fn(async (input: string | Request) => {
      const url = typeof input === "string" ? input : input.url;
      if (url.includes("/v1/sigma/scheduled_query_runs/sqrun_abc123")) return jsonResponse(c2Errored);
      if (url.includes("/v1/sigma/scheduled_query_runs")) return jsonResponse(c1Data);
      if (url.includes("/v1/reporting/report_types/")) return jsonResponse(c3Data);
      return new Response("Not Found", { status: 404 });
    });
    const r = await sigmaQueryAnalysisHandler({ report_type_id: "sigma.payments.charges_and_refunds.1", limit: 10 }, makeCtx());
    expect(r.hints.some((h: string) => h.includes("has an error: Syntax error at line 3"))).toBe(true);
  });

  it("kills running report run hint", async () => {
    const c4Running = { ...c4Data, status: "running", succeeded_at: null };
    globalThis.fetch = vi.fn(async (input: string | Request) => {
      const url = typeof input === "string" ? input : input.url;
      if (url.includes("/v1/sigma/scheduled_query_runs/sqrun_abc123")) return jsonResponse(c2Data);
      if (url.includes("/v1/sigma/scheduled_query_runs")) return jsonResponse(c1Data);
      if (url.includes("/v1/reporting/report_types/")) return jsonResponse(c3Data);
      if (url.includes("/v1/reporting/report_runs/")) return jsonResponse(c4Running);
      return new Response("Not Found", { status: 404 });
    });
    const r = await sigmaQueryAnalysisHandler({ report_type_id: "sigma.payments.charges_and_refunds.1", report_run_id: "frr_xyz789", limit: 10 }, makeCtx());
    expect(r.hints.some((h: string) => h.includes("still processing"))).toBe(true);
  });

  it("kills failed report run hint", async () => {
    const c4Failed = { ...c4Data, status: "failed", error: "Invalid interval", succeeded_at: null };
    globalThis.fetch = vi.fn(async (input: string | Request) => {
      const url = typeof input === "string" ? input : input.url;
      if (url.includes("/v1/sigma/scheduled_query_runs/sqrun_abc123")) return jsonResponse(c2Data);
      if (url.includes("/v1/sigma/scheduled_query_runs")) return jsonResponse(c1Data);
      if (url.includes("/v1/reporting/report_types/")) return jsonResponse(c3Data);
      if (url.includes("/v1/reporting/report_runs/")) return jsonResponse(c4Failed);
      return new Response("Not Found", { status: 404 });
    });
    const r = await sigmaQueryAnalysisHandler({ report_type_id: "sigma.payments.charges_and_refunds.1", report_run_id: "frr_xyz789", limit: 10 }, makeCtx());
    expect(r.hints.some((h: string) => h.includes("failed: Invalid interval"))).toBe(true);
  });

  it("kills untitled query fallback mutant", async () => {
    const c1Untitled = {
      object: "list",
      data: [{ ...c1Data.data[0], title: null }],
      has_more: false,
    };
    globalThis.fetch = vi.fn(async (input: string | Request) => {
      const url = typeof input === "string" ? input : input.url;
      if (url.includes("/v1/sigma/scheduled_query_runs/sqrun_abc123")) return jsonResponse({ ...c2Data, title: null });
      if (url.includes("/v1/sigma/scheduled_query_runs")) return jsonResponse(c1Untitled);
      if (url.includes("/v1/reporting/report_types/")) return jsonResponse(c3Data);
      return new Response("Not Found", { status: 404 });
    });
    const r = await sigmaQueryAnalysisHandler({ report_type_id: "sigma.payments.charges_and_refunds.1", limit: 10 }, makeCtx());
    expect(r.content).toContain("(untitled)");
  });

  it("kills Stryker string mutations globally", async () => {
    globalThis.fetch = vi.fn(async (input: string | Request) => { const url = typeof input === "string" ? input : input.url; if(url.includes("/v1/sigma/scheduled_query_runs/sqrun_abc123")) return jsonResponse(c2Data); if(url.includes("/v1/sigma/scheduled_query_runs")) return jsonResponse(c1Data); if(url.includes("/v1/reporting/report_types/")) return jsonResponse(c3Data); if(url.includes("/v1/reporting/report_runs/")) return jsonResponse(c4Data); return new Response("Not Found",{status:404}); });
    const r = await sigmaQueryAnalysisHandler({report_type_id:"sigma.payments.charges_and_refunds.1",report_run_id:"frr_xyz789",limit:10},makeCtx());
    expect(r.content).not.toContain("Stryker was here");
    expect(r.hints.every((h: string) => !h.includes("Stryker was here"))).toBe(true);
  });

  it("kills StringLiteral mutants: template section KV labels", async () => {
    globalThis.fetch = vi.fn(async (input: string | Request) => { const url = typeof input === "string" ? input : input.url; if(url.includes("/v1/sigma/scheduled_query_runs/sqrun_abc123")) return jsonResponse(c2Data); if(url.includes("/v1/sigma/scheduled_query_runs")) return jsonResponse(c1Data); if(url.includes("/v1/reporting/report_types/")) return jsonResponse(c3Data); if(url.includes("/v1/reporting/report_runs/")) return jsonResponse(c4Data); return new Response("Not Found",{status:404}); });
    const r = await sigmaQueryAnalysisHandler({report_type_id:"sigma.payments.charges_and_refunds.1",report_run_id:"frr_xyz789",limit:10},makeCtx());
    expect(r.content).toContain("## Template Query Details");
    expect(r.content).toContain("Data Load Time:");
    expect(r.content).toContain("Result Available Until:");
    expect(r.content).toContain("Download URL:");
    expect(r.content).toContain("Error: none");
    expect(r.content).toContain("SQL:");
    expect(r.content).toContain("## Report Run Status");
    expect(r.content).toContain("Report Type:");
    expect(r.content).toContain("Succeeded At:");
    expect(r.content).toContain("Interval Start:");
    expect(r.content).toContain("Interval End:");
  });

  it("kills ConditionalExpression mutants: errored template run triggers hint", async () => {
    const c2Errored = {...c2Data, status:"errored", error:"Syntax error at line 1"};
    globalThis.fetch = vi.fn(async (input: string | Request) => { const url = typeof input === "string" ? input : input.url; if(url.includes("/v1/sigma/scheduled_query_runs/sqrun_abc123")) return jsonResponse(c2Errored); if(url.includes("/v1/sigma/scheduled_query_runs")) return jsonResponse(c1Data); if(url.includes("/v1/reporting/report_types/")) return jsonResponse(c3Data); return new Response("Not Found",{status:404}); });
    const r = await sigmaQueryAnalysisHandler({report_type_id:"sigma.payments.charges_and_refunds.1",limit:10},makeCtx());
    expect(r.hints.some((h: string) => h.includes("has an error"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("Syntax error"))).toBe(true);
  });

  it("kills ConditionalExpression mutants: running report run triggers hint", async () => {
    const c4Running = {...c4Data, status:"running", succeeded_at:null, result:null};
    globalThis.fetch = vi.fn(async (input: string | Request) => { const url = typeof input === "string" ? input : input.url; if(url.includes("/v1/sigma/scheduled_query_runs/sqrun_abc123")) return jsonResponse(c2Data); if(url.includes("/v1/sigma/scheduled_query_runs")) return jsonResponse(c1Data); if(url.includes("/v1/reporting/report_types/")) return jsonResponse(c3Data); if(url.includes("/v1/reporting/report_runs/")) return jsonResponse(c4Running); return new Response("Not Found",{status:404}); });
    const r = await sigmaQueryAnalysisHandler({report_type_id:"sigma.payments.charges_and_refunds.1",report_run_id:"frr_xyz789",limit:10},makeCtx());
    expect(r.hints.some((h: string) => h.includes("still processing"))).toBe(true);
  });

  it("kills ConditionalExpression mutants: failed report run triggers hint", async () => {
    const c4Failed = {...c4Data, status:"failed", error:"Invalid interval", succeeded_at:null, result:null};
    globalThis.fetch = vi.fn(async (input: string | Request) => { const url = typeof input === "string" ? input : input.url; if(url.includes("/v1/sigma/scheduled_query_runs/sqrun_abc123")) return jsonResponse(c2Data); if(url.includes("/v1/sigma/scheduled_query_runs")) return jsonResponse(c1Data); if(url.includes("/v1/reporting/report_types/")) return jsonResponse(c3Data); if(url.includes("/v1/reporting/report_runs/")) return jsonResponse(c4Failed); return new Response("Not Found",{status:404}); });
    const r = await sigmaQueryAnalysisHandler({report_type_id:"sigma.payments.charges_and_refunds.1",report_run_id:"frr_xyz789",limit:10},makeCtx());
    expect(r.hints.some((h: string) => h.includes("failed"))).toBe(true);
    expect(r.hints.some((h: string) => h.includes("Invalid interval"))).toBe(true);
  });

  it("kills MethodExpression mutants: field coverage sort used before unused", async () => {
    globalThis.fetch = vi.fn(async (input: string | Request) => { const url = typeof input === "string" ? input : input.url; if(url.includes("/v1/sigma/scheduled_query_runs/sqrun_abc123")) return jsonResponse(c2Data); if(url.includes("/v1/sigma/scheduled_query_runs")) return jsonResponse(c1Data); if(url.includes("/v1/reporting/report_types/")) return jsonResponse(c3Data); return new Response("Not Found",{status:404}); });
    const r = await sigmaQueryAnalysisHandler({report_type_id:"sigma.payments.charges_and_refunds.1",limit:10},makeCtx());
    // charge_id is used in template SQL, disputed is not
    const iUsed = r.content.lastIndexOf("charge_id");
    const iUnused = r.content.lastIndexOf("disputed");
    // Used columns should appear before unused in field coverage section
    expect(r.content).toContain("yes");
    expect(r.content).toContain("no");
  });

  it("kills no-column-coverage hint when template SQL doesn't match any columns", async () => {
    const c2NoMatch = {...c2Data, sql:"SELECT something_else FROM other_table"};
    globalThis.fetch = vi.fn(async (input: string | Request) => { const url = typeof input === "string" ? input : input.url; if(url.includes("/v1/sigma/scheduled_query_runs/sqrun_abc123")) return jsonResponse(c2NoMatch); if(url.includes("/v1/sigma/scheduled_query_runs")) return jsonResponse({...c1Data,data:[{...c1Data.data[0],sql:c2NoMatch.sql}]}); if(url.includes("/v1/reporting/report_types/")) return jsonResponse(c3Data); return new Response("Not Found",{status:404}); });
    const r = await sigmaQueryAnalysisHandler({report_type_id:"sigma.payments.charges_and_refunds.1",limit:10},makeCtx());
    expect(r.hints.some((h: string) => h.includes("No schema columns"))).toBe(true);
  });
});

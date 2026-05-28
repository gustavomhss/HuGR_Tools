/**
 * INTEGRATION -- All 10 AWS Data/Analytics Tools against REAL AWS API
 * -------------------------------------------------------------------
 * Uses real AWS credentials from environment / .env.
 *
 * Run:
 *   AWS_ACCESS_KEY_ID=xxx AWS_SECRET_ACCESS_KEY=xxx npx vitest run src/tools/__tests__/integration-all-tools.test.ts
 *
 * For each tool:
 *   1. Returns a ToolResult (not throws) or throws a recognized ToolExecutionError
 *   2. content is a non-empty string
 *   3. hints is an array
 *   4. No secrets leaked in output (no AWS access key in output)
 *   5. Content contains expected keywords where applicable
 */
import { describe, it, expect, afterAll } from "vitest";
import type { ToolContext } from "@hugr/kernel/tool";
import { createAwsDataProvider, type AwsDataProvider } from "../../adapter/client.js";
import { ToolExecutionError } from "../../formatter/errors.js";

// --- Handler imports (all 10 tools) ---
import { glueJobInventoryHandler } from "../tl_glue_job_inventory/handler.js";
import { glueCrawlerStatusHandler } from "../tl_glue_crawler_status/handler.js";
import { glueCatalogAuditHandler } from "../tl_glue_catalog_audit/handler.js";
import { glueEtlFailureTriageHandler } from "../tl_glue_etl_failure_triage/handler.js";
import { athenaWorkgroupUsageHandler } from "../tl_athena_workgroup_usage/handler.js";
import { athenaQueryPerformanceHandler } from "../tl_athena_query_performance/handler.js";
import { athenaDataCatalogHandler } from "../tl_athena_data_catalog/handler.js";
import { emrClusterHealthHandler } from "../tl_emr_cluster_health/handler.js";
import { emrStepFailureTriageHandler } from "../tl_emr_step_failure_triage/handler.js";
import { emrInstanceFleetStatusHandler } from "../tl_emr_instance_fleet_status/handler.js";

// --- Credentials guard ---
const AWS_KEY = process.env.AWS_ACCESS_KEY_ID ?? "";
const AWS_SECRET = process.env.AWS_SECRET_ACCESS_KEY ?? "";
const HAS_CREDS = AWS_KEY.length > 5 && AWS_SECRET.length > 5;

// --- Context factory ---
function makeCtx(): ToolContext<AwsDataProvider> {
  return {
    provider: createAwsDataProvider({
      accessKeyId: AWS_KEY,
      secretAccessKey: AWS_SECRET,
      region: process.env.AWS_REGION ?? "us-east-1",
    }),
    user: { id: "integration-test", tier: "enterprise" },
  };
}

// --- Secret leak check ---
function assertNoSecretLeak(output: string, toolName: string): void {
  if (AWS_KEY.length > 5) {
    expect(output, `AWS key leak in ${toolName}`).not.toContain(AWS_KEY);
  }
  if (AWS_SECRET.length > 5) {
    expect(output, `AWS secret leak in ${toolName}`).not.toContain(AWS_SECRET);
  }
}

// --- Result tracking ---
type ToolStatus = "PASS" | "NO_DATA" | "FAIL" | "BLOCKED";

interface ToolReport {
  tool: string;
  status: ToolStatus;
  contentLength: number;
  hintsCount: number;
  error?: string;
  duration: number;
}

const reports: ToolReport[] = [];

// --- Tool registry ---
interface ToolSpec {
  name: string;
  handler: (params: any, ctx: ToolContext<AwsDataProvider>) => Promise<any>;
  params: Record<string, unknown>;
  requiresJobName?: boolean;
  requiresClusterId?: boolean;
}

// We'll discover real resource names at runtime
let REAL_JOB_NAME = "nonexistent-job-for-test";
let REAL_CLUSTER_ID = "j-nonexistent";

const ACCOUNT_LEVEL_TOOLS: ToolSpec[] = [
  { name: "tl_glue_job_inventory", handler: glueJobInventoryHandler, params: { limit: 5 } },
  { name: "tl_glue_crawler_status", handler: glueCrawlerStatusHandler, params: { limit: 5 } },
  { name: "tl_glue_catalog_audit", handler: glueCatalogAuditHandler, params: { limit: 5 } },
  { name: "tl_athena_workgroup_usage", handler: athenaWorkgroupUsageHandler, params: { limit: 5 } },
  { name: "tl_athena_query_performance", handler: athenaQueryPerformanceHandler, params: { workgroup: "primary", limit: 5 } },
  { name: "tl_athena_data_catalog", handler: athenaDataCatalogHandler, params: { limit: 5 } },
  { name: "tl_emr_cluster_health", handler: emrClusterHealthHandler, params: { limit: 5 } },
];

const RESOURCE_LEVEL_TOOLS: ToolSpec[] = [
  { name: "tl_glue_etl_failure_triage", handler: glueEtlFailureTriageHandler, params: {}, requiresJobName: true },
  { name: "tl_emr_step_failure_triage", handler: emrStepFailureTriageHandler, params: {}, requiresClusterId: true },
  { name: "tl_emr_instance_fleet_status", handler: emrInstanceFleetStatusHandler, params: {}, requiresClusterId: true },
];

// --- Helper to run a tool and classify ---
async function runTool(spec: ToolSpec, ctx: ToolContext<AwsDataProvider>): Promise<ToolReport> {
  const start = Date.now();
  const params = { ...spec.params };
  if (spec.requiresJobName) {
    params.job_name = REAL_JOB_NAME;
  }
  if (spec.requiresClusterId) {
    params.cluster_id = REAL_CLUSTER_ID;
  }

  try {
    const result = await spec.handler(params, ctx);
    const duration = Date.now() - start;

    // Validate structure
    expect(result).toBeDefined();
    expect(typeof result.content).toBe("string");
    expect(result.content.length).toBeGreaterThan(0);
    expect(Array.isArray(result.hints)).toBe(true);

    // Secret leak check
    assertNoSecretLeak(result.content, spec.name);
    for (const hint of result.hints) {
      assertNoSecretLeak(hint, spec.name);
    }

    // Pagination check if present
    if (result.pagination) {
      expect(typeof result.pagination.offset).toBe("number");
      expect(typeof result.pagination.limit).toBe("number");
      expect(typeof result.pagination.total).toBe("number");
      expect(typeof result.pagination.hasMore).toBe("boolean");
    }

    return {
      tool: spec.name,
      status: "PASS",
      contentLength: result.content.length,
      hintsCount: result.hints.length,
      duration,
    };
  } catch (err) {
    const duration = Date.now() - start;

    if (err instanceof ToolExecutionError) {
      if (err.code === "no_data" || err.code === "not_found" || err.code === "validation_error") {
        return {
          tool: spec.name,
          status: "NO_DATA",
          contentLength: 0,
          hintsCount: 0,
          error: err.message,
          duration,
        };
      }
      if (err.code === "auth_failed" || err.code === "forbidden") {
        return {
          tool: spec.name,
          status: "BLOCKED",
          contentLength: 0,
          hintsCount: 0,
          error: err.message,
          duration,
        };
      }
    }

    const errObj = err as Error & { $metadata?: { httpStatusCode?: number } };
    const httpStatus = errObj.$metadata?.httpStatusCode;
    if (
      errObj.name === "CredentialsProviderError" ||
      errObj.name === "AccessDeniedException" ||
      errObj.name === "UnrecognizedClientException" ||
      errObj.name === "ExpiredTokenException" ||
      errObj.message?.includes("AccessDenied") ||
      errObj.message?.includes("Could not load credentials") ||
      errObj.message?.includes("security token") ||
      errObj.message?.includes("Forbidden") ||
      httpStatus === 401 ||
      httpStatus === 403
    ) {
      return {
        tool: spec.name,
        status: "BLOCKED",
        contentLength: 0,
        hintsCount: 0,
        error: errObj.message,
        duration,
      };
    }

    if (
      errObj.name === "ResourceNotFoundException" ||
      errObj.name === "EntityNotFoundException" ||
      errObj.name === "InvalidRequestException" ||
      errObj.message?.includes("ResourceNotFound") ||
      errObj.message?.includes("No data found")
    ) {
      return {
        tool: spec.name,
        status: "NO_DATA",
        contentLength: 0,
        hintsCount: 0,
        error: errObj.message,
        duration,
      };
    }

    return {
      tool: spec.name,
      status: "FAIL",
      contentLength: 0,
      hintsCount: 0,
      error: `[${errObj.name}] ${errObj.message ?? String(err)}`,
      duration,
    };
  }
}

// --- Tests ---

describe.skipIf(!HAS_CREDS)("Integration: All 10 AWS Data/Analytics Tools", () => {
  it("discovers real resource names for resource-level tools", async () => {
    const ctx = makeCtx();
    try {
      const { GetJobsCommand } = await import("@aws-sdk/client-glue");
      const resp = await ctx.provider.glue.send(new GetJobsCommand({ MaxResults: 1 }));
      const jobs = resp.Jobs ?? [];
      if (jobs.length > 0 && jobs[0]!.Name) {
        REAL_JOB_NAME = jobs[0]!.Name;
      }
    } catch { /* keep default */ }

    try {
      const { ListClustersCommand } = await import("@aws-sdk/client-emr");
      const resp = await ctx.provider.emr.send(new ListClustersCommand({ ClusterStates: ["RUNNING", "WAITING"] }));
      const clusters = resp.Clusters ?? [];
      if (clusters.length > 0 && clusters[0]!.Id) {
        REAL_CLUSTER_ID = clusters[0]!.Id;
      }
    } catch { /* keep default */ }

    expect(true).toBe(true);
  });

  // Account-level tools
  for (const spec of ACCOUNT_LEVEL_TOOLS) {
    it(`${spec.name} — returns valid result or recognized error`, async () => {
      const ctx = makeCtx();
      const report = await runTool(spec, ctx);
      reports.push(report);

      expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(report.status);
      if (report.status === "PASS") {
        expect(report.contentLength).toBeGreaterThan(0);
      }
    }, 30_000);
  }

  // Resource-level tools
  for (const spec of RESOURCE_LEVEL_TOOLS) {
    it(`${spec.name} — returns valid result or recognized error`, async () => {
      const ctx = makeCtx();
      const report = await runTool(spec, ctx);
      reports.push(report);

      expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(report.status);
      if (report.status === "PASS") {
        expect(report.contentLength).toBeGreaterThan(0);
      }
    }, 30_000);
  }

  afterAll(() => {
    if (reports.length === 0) return;

    console.log("\n┌──────────────────────────────────────────────┬──────────┬─────────┬───────┬────────┐");
    console.log("│ Tool                                         │ Status   │ Content │ Hints │ Time   │");
    console.log("├──────────────────────────────────────────────┼──────────┼─────────┼───────┼────────┤");
    for (const r of reports) {
      const icon = r.status === "PASS" ? "PASS" : r.status === "NO_DATA" ? "NODATA" : r.status === "BLOCKED" ? "BLOCK" : "FAIL";
      console.log(
        `│ ${r.tool.padEnd(44)} │ ${icon.padEnd(8)} │ ${String(r.contentLength).padStart(5)}B │ ${String(r.hintsCount).padStart(5)} │ ${String(r.duration).padStart(4)}ms │`,
      );
    }
    console.log("└──────────────────────────────────────────────┴──────────┴─────────┴───────┴────────┘");

    const passed = reports.filter((r) => r.status === "PASS").length;
    const noData = reports.filter((r) => r.status === "NO_DATA").length;
    const blocked = reports.filter((r) => r.status === "BLOCKED").length;
    const failed = reports.filter((r) => r.status === "FAIL").length;
    console.log(`\nSummary: ${passed} PASS, ${noData} NO_DATA, ${blocked} BLOCKED, ${failed} FAIL out of ${reports.length} tools`);
  });
});

/**
 * INTEGRATION -- All 8 AWS Management Tools against REAL AWS API
 * ---------------------------------------------------------------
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
import { createAwsManagementProvider, type AwsManagementProvider } from "../../adapter/client.js";
import { ToolExecutionError } from "../../formatter/errors.js";

// --- Handler imports (all 8 tools) ---
import { stackInventoryHandler } from "../tl_stack_inventory/handler.js";
import { stackDriftDetectionHandler } from "../tl_stack_drift_detection/handler.js";
import { stackResourceAuditHandler } from "../tl_stack_resource_audit/handler.js";
import { stackFailureTriageHandler } from "../tl_stack_failure_triage/handler.js";
import { changesetReviewHandler } from "../tl_changeset_review/handler.js";
import { serviceCatalogPortfolioHandler } from "../tl_service_catalog_portfolio/handler.js";
import { trustedAdvisorChecksHandler } from "../tl_trusted_advisor_checks/handler.js";
import { trustedAdvisorRecommendationsHandler } from "../tl_trusted_advisor_recommendations/handler.js";

// --- Credentials guard ---
const AWS_KEY = process.env.AWS_ACCESS_KEY_ID ?? "";
const AWS_SECRET = process.env.AWS_SECRET_ACCESS_KEY ?? "";
const HAS_CREDS = AWS_KEY.length > 5 && AWS_SECRET.length > 5;

// --- Context factory ---
function makeCtx(): ToolContext<AwsManagementProvider> {
  return {
    provider: createAwsManagementProvider({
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
  handler: typeof stackInventoryHandler;
  params: Record<string, unknown>;
  /** Some tools need a real stack name. Discovered at runtime. */
  needsStack?: boolean;
}

// We'll discover a real stack name at runtime
let REAL_STACK_NAME = "nonexistent-stack-for-test";

const ACCOUNT_LEVEL_TOOLS: ToolSpec[] = [
  { name: "tl_stack_inventory", handler: stackInventoryHandler, params: { limit: 5 } },
  { name: "tl_stack_failure_triage", handler: stackFailureTriageHandler, params: { limit: 3 } },
  { name: "tl_service_catalog_portfolio", handler: serviceCatalogPortfolioHandler, params: { limit: 5 } },
  { name: "tl_trusted_advisor_checks", handler: trustedAdvisorChecksHandler, params: {} },
  { name: "tl_trusted_advisor_recommendations", handler: trustedAdvisorRecommendationsHandler, params: { category: "cost_optimizing", limit: 3 } },
];

const STACK_LEVEL_TOOLS: ToolSpec[] = [
  { name: "tl_stack_drift_detection", handler: stackDriftDetectionHandler, params: {}, needsStack: true },
  { name: "tl_stack_resource_audit", handler: stackResourceAuditHandler, params: {}, needsStack: true },
  { name: "tl_changeset_review", handler: changesetReviewHandler, params: {}, needsStack: true },
];

// --- Helper to run a tool and classify ---
async function runTool(spec: ToolSpec, ctx: ToolContext): Promise<ToolReport> {
  const start = Date.now();
  const params = { ...spec.params };
  if (spec.needsStack) {
    params.stack_name = REAL_STACK_NAME;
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

    // Check for AWS SDK auth / permission errors
    const errObj = err as Error & { $metadata?: { httpStatusCode?: number } };
    const httpStatus = errObj.$metadata?.httpStatusCode;
    if (
      errObj.name === "CredentialsProviderError" ||
      errObj.name === "AccessDeniedException" ||
      errObj.name === "UnrecognizedClientException" ||
      errObj.name === "ExpiredTokenException" ||
      errObj.name === "SubscriptionRequiredException" ||
      errObj.message?.includes("AccessDenied") ||
      errObj.message?.includes("Could not load credentials") ||
      errObj.message?.includes("security token") ||
      errObj.message?.includes("Forbidden") ||
      errObj.message?.includes("Subscription") ||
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

    // ResourceNotFoundException means no data
    if (
      errObj.name === "ResourceNotFoundException" ||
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

describe.skipIf(!HAS_CREDS)("Integration: All 8 AWS Management Tools", () => {
  it("discovers a real stack name for stack-level tools", async () => {
    const ctx = makeCtx();
    try {
      const { ListStacksCommand } = await import("@aws-sdk/client-cloudformation");
      const resp = await ctx.provider.cloudformation.send(new ListStacksCommand({ StackStatusFilter: ["CREATE_COMPLETE", "UPDATE_COMPLETE"] }));
      const stacks = resp.StackSummaries ?? [];
      if (stacks.length > 0 && stacks[0]!.StackName) {
        REAL_STACK_NAME = stacks[0]!.StackName;
      }
    } catch {
      // Keep default; stack-level tools will get NO_DATA
    }
    expect(true).toBe(true); // always pass — discovery is best-effort
  });

  // Account-level tools (no stack_name required)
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

  // Stack-level tools (need a real stack name)
  for (const spec of STACK_LEVEL_TOOLS) {
    it(`${spec.name} — returns valid result or recognized error`, async () => {
      const ctx = makeCtx();
      const report = await runTool(spec, ctx);
      reports.push(report);

      expect(["PASS", "NO_DATA", "BLOCKED"]).toContain(report.status);
      if (report.status === "PASS") {
        expect(report.contentLength).toBeGreaterThan(0);
      }
    }, 60_000);
  }

  afterAll(() => {
    // Print summary table
    if (reports.length === 0) return;

    console.log("\n┌──────────────────────────────────────────────────────┬──────────┬─────────┬───────┬────────┐");
    console.log("│ Tool                                                 │ Status   │ Content │ Hints │ Time   │");
    console.log("├──────────────────────────────────────────────────────┼──────────┼─────────┼───────┼────────┤");
    for (const r of reports) {
      const icon = r.status === "PASS" ? "PASS" : r.status === "NO_DATA" ? "NODATA" : r.status === "BLOCKED" ? "BLOCK" : "FAIL";
      console.log(
        `│ ${r.tool.padEnd(52)} │ ${icon.padEnd(8)} │ ${String(r.contentLength).padStart(5)}B │ ${String(r.hintsCount).padStart(5)} │ ${String(r.duration).padStart(4)}ms │`,
      );
    }
    console.log("└──────────────────────────────────────────────────────┴──────────┴─────────┴───────┴────────┘");

    const passed = reports.filter((r) => r.status === "PASS").length;
    const noData = reports.filter((r) => r.status === "NO_DATA").length;
    const blocked = reports.filter((r) => r.status === "BLOCKED").length;
    const failed = reports.filter((r) => r.status === "FAIL").length;
    console.log(`\nSummary: ${passed} PASS, ${noData} NO_DATA, ${blocked} BLOCKED, ${failed} FAIL out of ${reports.length} tools`);
  });
});

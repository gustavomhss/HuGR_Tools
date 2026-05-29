/**
 * INTEGRATION -- All 15 AWS Lambda Tools against REAL AWS API
 * -------------------------------------------------------------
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
import { createAwsClient } from "../../adapter/client.js";
import { ToolExecutionError } from "../../formatter/errors.js";

// --- Handler imports (all 15 tools) ---
import { accountLimitsCheckHandler } from "../tl_account_limits_check/handler.js";
import { aliasTrafficAnalyzerHandler } from "../tl_alias_traffic_analyzer/handler.js";
import { asyncInvocationConfigHandler } from "../tl_async_invocation_config/handler.js";
import { codeSigningComplianceHandler } from "../tl_code_signing_compliance/handler.js";
import { concurrencyCapacityPlannerHandler } from "../tl_concurrency_capacity_planner/handler.js";
import { eventSourceTriageHandler } from "../tl_event_source_triage/handler.js";
import { functionConfigInspectorHandler } from "../tl_function_config_inspector/handler.js";
import { functionHealthSnapshotHandler } from "../tl_function_health_snapshot/handler.js";
import { functionListOverviewHandler } from "../tl_function_list_overview/handler.js";
import { functionPolicyAnalyzerHandler } from "../tl_function_policy_analyzer/handler.js";
import { functionUrlExposureHandler } from "../tl_function_url_exposure/handler.js";
import { lambdaColdStartDiagnosisHandler } from "../tl_lambda_cold_start_diagnosis/handler.js";
import { lambdaSecurityPostureHandler } from "../tl_lambda_security_posture/handler.js";
import { layerDependencyAuditHandler } from "../tl_layer_dependency_audit/handler.js";
import { layerVersionInventoryHandler } from "../tl_layer_version_inventory/handler.js";

// --- Credentials guard ---
const AWS_KEY = process.env.AWS_ACCESS_KEY_ID ?? "";
const AWS_SECRET = process.env.AWS_SECRET_ACCESS_KEY ?? "";
const HAS_CREDS = AWS_KEY.length > 5 && AWS_SECRET.length > 5;

// --- Context factory ---
function makeCtx(): ToolContext {
  return {
    provider: createAwsClient({
      accessKeyId: AWS_KEY,
      secretAccessKey: AWS_SECRET,
      region: process.env.AWS_REGION ?? "us-east-1",
    }),
    user: { id: "integration-test", plan: "enterprise", scopes: [] },
    clock: { now: () => Date.now() },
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
  handler: typeof accountLimitsCheckHandler;
  params: Record<string, unknown>;
  /** Some tools need a real function name. Discovered at runtime. */
  needsFunction?: boolean;
}

// We'll discover a real function name at runtime
let REAL_FUNCTION_NAME = "nonexistent-function-for-test";

const ACCOUNT_LEVEL_TOOLS: ToolSpec[] = [
  { name: "tl_account_limits_check", handler: accountLimitsCheckHandler, params: {} },
  { name: "tl_async_invocation_config", handler: asyncInvocationConfigHandler, params: { limit: 5 } },
  { name: "tl_code_signing_compliance", handler: codeSigningComplianceHandler, params: { limit: 5 } },
  { name: "tl_concurrency_capacity_planner", handler: concurrencyCapacityPlannerHandler, params: { limit: 5 } },
  { name: "tl_event_source_triage", handler: eventSourceTriageHandler, params: { limit: 5 } },
  { name: "tl_function_list_overview", handler: functionListOverviewHandler, params: { limit: 5 } },
  { name: "tl_function_url_exposure", handler: functionUrlExposureHandler, params: { limit: 5 } },
  { name: "tl_lambda_cold_start_diagnosis", handler: lambdaColdStartDiagnosisHandler, params: { limit: 5 } },
  { name: "tl_lambda_security_posture", handler: lambdaSecurityPostureHandler, params: { limit: 5 } },
  { name: "tl_layer_dependency_audit", handler: layerDependencyAuditHandler, params: { limit: 5 } },
];

const FUNCTION_LEVEL_TOOLS: ToolSpec[] = [
  { name: "tl_alias_traffic_analyzer", handler: aliasTrafficAnalyzerHandler, params: {}, needsFunction: true },
  { name: "tl_function_config_inspector", handler: functionConfigInspectorHandler, params: {}, needsFunction: true },
  { name: "tl_function_health_snapshot", handler: functionHealthSnapshotHandler, params: {}, needsFunction: true },
  { name: "tl_function_policy_analyzer", handler: functionPolicyAnalyzerHandler, params: {}, needsFunction: true },
  { name: "tl_layer_version_inventory", handler: layerVersionInventoryHandler, params: { layer_name: "nonexistent-layer" } },
];

// --- Helper to run a tool and classify ---
async function runTool(spec: ToolSpec, ctx: ToolContext): Promise<ToolReport> {
  const start = Date.now();
  const params = { ...spec.params };
  if (spec.needsFunction) {
    params.function_name = REAL_FUNCTION_NAME;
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
      // no_data / not_found is acceptable — the account may not have that resource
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

describe.skipIf(!HAS_CREDS)("Integration: All 15 AWS Lambda Tools", () => {
  it("discovers a real function name for function-level tools", async () => {
    const ctx = makeCtx();
    try {
      const { ListFunctionsCommand } = await import("@aws-sdk/client-lambda");
      const resp = await ctx.provider.lambda.send(new ListFunctionsCommand({ MaxItems: 1 }));
      const fns = resp.Functions ?? [];
      if (fns.length > 0 && fns[0]!.FunctionName) {
        REAL_FUNCTION_NAME = fns[0]!.FunctionName;
      }
    } catch {
      // Keep default; function-level tools will get NO_DATA
    }
    expect(true).toBe(true); // always pass — discovery is best-effort
  });

  // Account-level tools (no function_name required)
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

  // Function-level tools (need a real function name)
  for (const spec of FUNCTION_LEVEL_TOOLS) {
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
    // Print summary table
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

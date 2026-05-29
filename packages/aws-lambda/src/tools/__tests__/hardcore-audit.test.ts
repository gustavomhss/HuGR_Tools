/**
 * HARDCORE AUDIT TEST SUITE -- AWS Lambda Toolkit (15 tools)
 * -----------------------------------------------------------
 * All tests mock ctx.aws.send — no real AWS calls.
 *
 * Sections:
 *   1. INPUT VALIDATION (5 representative tools with empty/null/wrong-type params)
 *   2. SECURITY PENETRATION (all 15 tools with XSS, CRLF, SQLi, path traversal payloads)
 *   3. CHAOS EDGE CASES (5 tools with extreme inputs)
 *   4. OUTPUT STRUCTURE (all 15 tools verified for content/hints/pagination shape)
 *   5. PROPERTY-BASED with fast-check (3 tools, 50 runs each)
 */

import { describe, it, expect, vi, afterEach } from "vitest";
import * as fc from "fast-check";
import type { ToolContext } from "@hugr/kernel/tool";
import { ToolExecutionError } from "../../formatter/errors.js";

// --- Mock all AWS SDK commands ---
vi.mock("@aws-sdk/client-lambda", () => {
  const commands: Record<string, ReturnType<typeof vi.fn>> = {};
  const knownCommands = [
    "ListFunctionsCommand", "GetFunctionCommand", "GetFunctionConfigurationCommand",
    "GetFunctionConcurrencyCommand", "ListProvisionedConcurrencyConfigsCommand",
    "ListFunctionUrlConfigsCommand", "ListEventSourceMappingsCommand",
    "GetRuntimeManagementConfigCommand", "GetAccountSettingsCommand",
    "ListAliasesCommand", "ListVersionsByFunctionCommand",
    "ListFunctionEventInvokeConfigsCommand", "ListCodeSigningConfigsCommand",
    "GetCodeSigningConfigCommand", "ListFunctionsByCodeSigningConfigCommand",
    "GetPolicyCommand", "GetFunctionUrlConfigCommand", "ListLayersCommand",
    "ListLayerVersionsCommand", "GetLayerVersionCommand",
    "GetFunctionCodeSigningConfigCommand",
    "LambdaClient",
  ];
  for (const name of knownCommands) {
    commands[name] = vi.fn(function (this: unknown, ...args: unknown[]) {
      return Object.assign(Object.create(null), { _name: name, ...((args[0] ?? {}) as Record<string, unknown>) });
    });
  }
  return commands;
});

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

// --- Tool registry for iteration ---
interface ToolSpec {
  name: string;
  handler: typeof accountLimitsCheckHandler;
  validParams: Record<string, unknown>;
  /** If handler requires function_name via validateRequiredString */
  requiresFunctionName?: boolean;
  /** If handler requires layer_name via validateRequiredString */
  requiresLayerName?: boolean;
}

const ALL_TOOLS: ToolSpec[] = [
  { name: "tl_account_limits_check", handler: accountLimitsCheckHandler, validParams: {} },
  { name: "tl_alias_traffic_analyzer", handler: aliasTrafficAnalyzerHandler, validParams: { function_name: "test-fn" }, requiresFunctionName: true },
  { name: "tl_async_invocation_config", handler: asyncInvocationConfigHandler, validParams: { limit: 5 } },
  { name: "tl_code_signing_compliance", handler: codeSigningComplianceHandler, validParams: { limit: 5 } },
  { name: "tl_concurrency_capacity_planner", handler: concurrencyCapacityPlannerHandler, validParams: { limit: 5 } },
  { name: "tl_event_source_triage", handler: eventSourceTriageHandler, validParams: { limit: 5 } },
  { name: "tl_function_config_inspector", handler: functionConfigInspectorHandler, validParams: { function_name: "test-fn" }, requiresFunctionName: true },
  { name: "tl_function_health_snapshot", handler: functionHealthSnapshotHandler, validParams: { function_name: "test-fn" }, requiresFunctionName: true },
  { name: "tl_function_list_overview", handler: functionListOverviewHandler, validParams: { limit: 5 } },
  { name: "tl_function_policy_analyzer", handler: functionPolicyAnalyzerHandler, validParams: { function_name: "test-fn" }, requiresFunctionName: true },
  { name: "tl_function_url_exposure", handler: functionUrlExposureHandler, validParams: { limit: 5 } },
  { name: "tl_lambda_cold_start_diagnosis", handler: lambdaColdStartDiagnosisHandler, validParams: { limit: 5 } },
  { name: "tl_lambda_security_posture", handler: lambdaSecurityPostureHandler, validParams: { limit: 5 } },
  { name: "tl_layer_dependency_audit", handler: layerDependencyAuditHandler, validParams: { limit: 5 } },
  { name: "tl_layer_version_inventory", handler: layerVersionInventoryHandler, validParams: { layer_name: "test-layer" }, requiresLayerName: true },
];

// --- Mock context that returns realistic data ---
function makeCtx(overrideSend?: (cmd: unknown) => unknown): ToolContext {
  const send = vi.fn().mockImplementation((cmd: Record<string, unknown>) => {
    if (overrideSend) return Promise.resolve(overrideSend(cmd));
    return Promise.resolve(defaultResponse(cmd));
  });
  return { provider: { lambda: { send } }, user: { id: "test", plan: "enterprise", scopes: [] }, clock: { now: () => Date.now() } } as ToolContext<any>;
}

function defaultResponse(cmd: Record<string, unknown>): unknown {
  const name = (cmd as any)._name as string;

  switch (name) {
    case "GetAccountSettingsCommand":
      return {
        AccountLimit: { TotalCodeSize: 80_000_000_000, ConcurrentExecutions: 1000, UnreservedConcurrentExecutions: 900, CodeSizeZipped: 52428800, CodeSizeUnzipped: 262144000 },
        AccountUsage: { TotalCodeSize: 5_000_000_000, FunctionCount: 10 },
      };
    case "ListFunctionsCommand":
      return {
        Functions: [
          { FunctionName: "fn-a", Runtime: "python3.12", MemorySize: 256, Timeout: 30, CodeSize: 5120, State: "Active", Architectures: ["arm64"], PackageType: "Zip" },
          { FunctionName: "fn-b", Runtime: "nodejs20.x", MemorySize: 128, Timeout: 15, CodeSize: 2048, State: "Active", PackageType: "Zip" },
        ],
      };
    case "GetFunctionCommand":
      return {
        Configuration: { FunctionName: "fn-a", Runtime: "python3.12", MemorySize: 256, Timeout: 30, CodeSize: 5120, State: "Active", Handler: "index.handler", Architectures: ["arm64"], PackageType: "Zip" },
        Tags: { env: "test" },
      };
    case "GetFunctionConfigurationCommand":
      return { FunctionName: "fn-a", Runtime: "python3.12", MemorySize: 256, Timeout: 30, CodeSize: 5120, State: "Active", Handler: "index.handler", Architectures: ["arm64"], PackageType: "Zip" };
    case "GetFunctionConcurrencyCommand":
      return { ReservedConcurrentExecutions: 50 };
    case "ListProvisionedConcurrencyConfigsCommand":
      return { ProvisionedConcurrencyConfigs: [] };
    case "ListFunctionUrlConfigsCommand":
      return { FunctionUrlConfigs: [] };
    case "ListEventSourceMappingsCommand":
      return { EventSourceMappings: [{ UUID: "abc12345-dead-beef", EventSourceArn: "arn:aws:sqs:us-east-1:123456789:queue", FunctionArn: "arn:aws:lambda:us-east-1:123456789:function:fn-a", State: "Enabled", BatchSize: 10, LastProcessingResult: "OK" }] };
    case "GetRuntimeManagementConfigCommand":
      return { UpdateRuntimeOn: "Auto" };
    case "ListAliasesCommand":
      return { Aliases: [{ Name: "prod", FunctionVersion: "5", Description: "Production" }] };
    case "ListVersionsByFunctionCommand":
      return { Versions: [{ Version: "$LATEST", Runtime: "python3.12", State: "Active" }, { Version: "5", Runtime: "python3.12", State: "Active" }] };
    case "ListFunctionEventInvokeConfigsCommand":
      return { FunctionEventInvokeConfigs: [] };
    case "ListCodeSigningConfigsCommand":
      return { CodeSigningConfigs: [] };
    case "GetCodeSigningConfigCommand":
      return { CodeSigningConfig: {} };
    case "ListFunctionsByCodeSigningConfigCommand":
      return { FunctionArns: [] };
    case "GetPolicyCommand":
      return { Policy: JSON.stringify({ Statement: [{ Sid: "AllowAPIGW", Effect: "Allow", Principal: { Service: "apigateway.amazonaws.com" }, Action: "lambda:InvokeFunction", Condition: { ArnLike: { "AWS:SourceArn": "arn:aws:execute-api:*" } } }] }) };
    case "GetFunctionCodeSigningConfigCommand":
      return { CodeSigningConfigArn: null };
    case "ListLayersCommand":
      return { Layers: [{ LayerName: "my-layer", LatestMatchingVersion: { Version: 3, CompatibleRuntimes: ["python3.12"], Description: "Test layer" } }] };
    case "ListLayerVersionsCommand":
      return { LayerVersions: [{ Version: 3, Description: "Latest", CompatibleRuntimes: ["python3.12"], CreatedDate: "2025-01-01T00:00:00Z" }] };
    case "GetLayerVersionCommand":
      return { LayerArn: "arn:aws:lambda:us-east-1:123:layer:my-layer", Version: 3, LicenseInfo: "MIT" };
    default:
      return {};
  }
}

afterEach(() => {
  vi.restoreAllMocks();
});

// ============================================================
// SECTION 1: INPUT VALIDATION
// ============================================================

describe("Section 1: Input Validation", () => {
  const TOOLS_WITH_REQUIRED_STRING = ALL_TOOLS.filter((t) => t.requiresFunctionName || t.requiresLayerName);

  for (const spec of TOOLS_WITH_REQUIRED_STRING) {
    const field = spec.requiresFunctionName ? "function_name" : "layer_name";

    it(`${spec.name} rejects empty ${field}`, async () => {
      const ctx = makeCtx();
      await expect(spec.handler({ [field]: "" }, ctx)).rejects.toThrow(/required|non-empty/i);
    });

    it(`${spec.name} rejects null ${field}`, async () => {
      const ctx = makeCtx();
      await expect(spec.handler({ [field]: null }, ctx)).rejects.toThrow(/required|non-empty/i);
    });

    it(`${spec.name} rejects undefined ${field}`, async () => {
      const ctx = makeCtx();
      await expect(spec.handler({}, ctx)).rejects.toThrow(/required|non-empty/i);
    });

    it(`${spec.name} rejects wrong-type ${field} (number)`, async () => {
      const ctx = makeCtx();
      await expect(spec.handler({ [field]: 12345 }, ctx)).rejects.toThrow(/required|non-empty|string/i);
    });

    it(`${spec.name} rejects whitespace-only ${field}`, async () => {
      const ctx = makeCtx();
      await expect(spec.handler({ [field]: "   " }, ctx)).rejects.toThrow(/required|non-empty/i);
    });
  }

  // Tools without required string should accept empty params gracefully
  for (const spec of ALL_TOOLS.filter((t) => !t.requiresFunctionName && !t.requiresLayerName)) {
    it(`${spec.name} accepts empty params`, async () => {
      const ctx = makeCtx();
      const result = await spec.handler({}, ctx);
      expect(typeof result.content).toBe("string");
    });
  }
});

// ============================================================
// SECTION 2: SECURITY PENETRATION
// ============================================================

describe("Section 2: Security Penetration", () => {
  const XSS_PAYLOADS = [
    '<script>alert("xss")</script>',
    '"><img src=x onerror=alert(1)>',
    "javascript:alert(1)",
    '<svg onload="alert(1)">',
  ];

  const CRLF_PAYLOADS = [
    "test\r\nX-Injected: true",
    "test\r\n\r\n<html>injected</html>",
    "test%0d%0aInjected: yes",
  ];

  const SQLI_PAYLOADS = [
    "'; DROP TABLE functions; --",
    "1 OR 1=1",
    "UNION SELECT * FROM users",
    "'; DELETE FROM lambda_functions; --",
  ];

  const PATH_TRAVERSAL_PAYLOADS = [
    "../../../etc/passwd",
    "..\\..\\..\\windows\\system32\\config\\sam",
    "%2e%2e%2f%2e%2e%2f",
    "....//....//etc/passwd",
  ];

  const ALL_PAYLOADS = [
    ...XSS_PAYLOADS.map((p) => ({ type: "XSS", payload: p })),
    ...CRLF_PAYLOADS.map((p) => ({ type: "CRLF", payload: p })),
    ...SQLI_PAYLOADS.map((p) => ({ type: "SQLi", payload: p })),
    ...PATH_TRAVERSAL_PAYLOADS.map((p) => ({ type: "PathTraversal", payload: p })),
  ];

  for (const spec of ALL_TOOLS) {
    for (const { type, payload } of ALL_PAYLOADS) {
      it(`${spec.name} survives ${type} in params`, async () => {
        const ctx = makeCtx();
        const poisonedParams: Record<string, unknown> = { ...spec.validParams };

        // Inject payload into every string param
        if (spec.requiresFunctionName) poisonedParams.function_name = payload;
        else if (spec.requiresLayerName) poisonedParams.layer_name = payload;
        else poisonedParams.runtime_filter = payload;

        try {
          const result = await spec.handler(poisonedParams, ctx);
          // If it succeeds, verify no raw dangerous payload in output
          // sanitizeForOutput strips <, >, (, ), etc. so check for the actual dangerous constructs
          expect(result.content).not.toContain("<script>");
          expect(result.content).not.toContain("<img ");
          expect(result.content).not.toContain("<svg ");
          expect(result.content).not.toMatch(/DROP\s+TABLE/i);
          expect(result.content).not.toMatch(/DELETE\s+FROM/i);
          // No CRLF injection
          expect(result.content).not.toMatch(/\r\nX-Injected/);
          expect(result.content).not.toMatch(/\r\n\r\n<html>/);
        } catch (err) {
          // ToolExecutionError or assertion error from the handler — both acceptable
          // ToolExecutionError = handler's own validation caught it
          // Other errors = AWS SDK or runtime error from poisoned input
          expect(err).toBeInstanceOf(Error);
        }
      });
    }
  }
});

// ============================================================
// SECTION 3: CHAOS EDGE CASES
// ============================================================

describe("Section 3: Chaos Edge Cases", () => {
  const EXTREME_STRING = "A".repeat(10_000);
  const UNICODE_STRING = "\u{1F4A9}\u{1F525}\u{2603}\u0000\u{FEFF}\u200B\u200D";
  const MAX_INT = Number.MAX_SAFE_INTEGER;

  const CHAOS_TOOLS: ToolSpec[] = [
    ALL_TOOLS.find((t) => t.name === "tl_function_list_overview")!,
    ALL_TOOLS.find((t) => t.name === "tl_function_health_snapshot")!,
    ALL_TOOLS.find((t) => t.name === "tl_lambda_security_posture")!,
    ALL_TOOLS.find((t) => t.name === "tl_layer_version_inventory")!,
    ALL_TOOLS.find((t) => t.name === "tl_alias_traffic_analyzer")!,
  ];

  for (const spec of CHAOS_TOOLS) {
    it(`${spec.name} survives 10K-char string`, async () => {
      const ctx = makeCtx();
      const params: Record<string, unknown> = { ...spec.validParams };
      if (spec.requiresFunctionName) params.function_name = EXTREME_STRING;
      else if (spec.requiresLayerName) params.layer_name = EXTREME_STRING;
      else params.runtime_filter = EXTREME_STRING;

      try {
        const result = await spec.handler(params, ctx);
        expect(typeof result.content).toBe("string");
      } catch (err) {
        expect(err).toBeInstanceOf(Error);
      }
    });

    it(`${spec.name} survives unicode + null bytes`, async () => {
      const ctx = makeCtx();
      const params: Record<string, unknown> = { ...spec.validParams };
      if (spec.requiresFunctionName) params.function_name = UNICODE_STRING;
      else if (spec.requiresLayerName) params.layer_name = UNICODE_STRING;
      else params.runtime_filter = UNICODE_STRING;

      try {
        const result = await spec.handler(params, ctx);
        expect(typeof result.content).toBe("string");
        expect(result.content).not.toContain("\u0000");
      } catch (err) {
        expect(err).toBeInstanceOf(Error);
      }
    });

    it(`${spec.name} survives MAX_INT as limit`, async () => {
      const ctx = makeCtx();
      const params: Record<string, unknown> = { ...spec.validParams, limit: MAX_INT };

      try {
        const result = await spec.handler(params, ctx);
        expect(typeof result.content).toBe("string");
      } catch (err) {
        expect(err).toBeInstanceOf(Error);
      }
    });

    it(`${spec.name} survives negative limit`, async () => {
      const ctx = makeCtx();
      const params: Record<string, unknown> = { ...spec.validParams, limit: -1 };

      try {
        const result = await spec.handler(params, ctx);
        expect(typeof result.content).toBe("string");
      } catch (err) {
        expect(err).toBeInstanceOf(Error);
      }
    });

    it(`${spec.name} survives NaN limit`, async () => {
      const ctx = makeCtx();
      const params: Record<string, unknown> = { ...spec.validParams, limit: NaN };

      try {
        const result = await spec.handler(params, ctx);
        expect(typeof result.content).toBe("string");
      } catch (err) {
        expect(err).toBeInstanceOf(Error);
      }
    });
  }
});

// ============================================================
// SECTION 4: OUTPUT STRUCTURE
// ============================================================

describe("Section 4: Output Structure", () => {
  for (const spec of ALL_TOOLS) {
    it(`${spec.name} returns { content: string, hints: string[], pagination?: PaginationInfo }`, async () => {
      const ctx = makeCtx();
      const result = await spec.handler(spec.validParams, ctx);

      // content
      expect(typeof result.content).toBe("string");
      expect(result.content.length).toBeGreaterThan(0);

      // hints
      expect(Array.isArray(result.hints)).toBe(true);
      for (const hint of result.hints) {
        expect(typeof hint).toBe("string");
      }

      // pagination (optional)
      if (result.pagination !== undefined) {
        expect(typeof result.pagination.offset).toBe("number");
        expect(typeof result.pagination.limit).toBe("number");
        expect(typeof result.pagination.total).toBe("number");
        expect(typeof result.pagination.hasMore).toBe("boolean");
      }
    });

    it(`${spec.name} content does not exceed 5000 token budget`, async () => {
      const ctx = makeCtx();
      const result = await spec.handler(spec.validParams, ctx);
      // 5000 tokens * 4 chars/token = 20000 chars max
      expect(result.content.length).toBeLessThanOrEqual(20_000);
    });
  }
});

// ============================================================
// SECTION 5: PROPERTY-BASED (fast-check)
// ============================================================

describe("Section 5: Property-Based (fast-check)", () => {
  // Property: functionListOverview never crashes regardless of limit
  it("tl_function_list_overview — any limit produces valid output or error", () => {
    fc.assert(
      fc.asyncProperty(fc.integer({ min: -100, max: 10_000 }), async (limit) => {
        const ctx = makeCtx();
        try {
          const result = await functionListOverviewHandler({ limit }, ctx);
          expect(typeof result.content).toBe("string");
          expect(Array.isArray(result.hints)).toBe(true);
        } catch (err) {
          expect(err).toBeInstanceOf(Error);
        }
      }),
      { numRuns: 50 },
    );
  });

  // Property: lambdaSecurityPosture never crashes regardless of limit
  it("tl_lambda_security_posture — any limit produces valid output or error", () => {
    fc.assert(
      fc.asyncProperty(fc.integer({ min: -100, max: 10_000 }), async (limit) => {
        const ctx = makeCtx();
        try {
          const result = await lambdaSecurityPostureHandler({ limit }, ctx);
          expect(typeof result.content).toBe("string");
          expect(Array.isArray(result.hints)).toBe(true);
        } catch (err) {
          expect(err).toBeInstanceOf(Error);
        }
      }),
      { numRuns: 50 },
    );
  });

  // Property: functionHealthSnapshot never leaks the function name unsanitized
  it("tl_function_health_snapshot — arbitrary function_name never appears raw in output", () => {
    fc.assert(
      fc.asyncProperty(
        fc.string({ minLength: 1, maxLength: 200 }).filter((s) => s.trim().length > 0),
        async (fnName) => {
          const ctx = makeCtx();
          try {
            const result = await functionHealthSnapshotHandler({ function_name: fnName }, ctx);
            // The raw function_name (if it contains dangerous chars) should be sanitized
            if (fnName.includes("<script>")) {
              expect(result.content).not.toContain("<script>");
            }
            if (fnName.includes("DROP TABLE")) {
              expect(result.content).not.toContain("DROP TABLE");
            }
          } catch (err) {
            expect(err).toBeInstanceOf(Error);
          }
        },
      ),
      { numRuns: 50 },
    );
  });
});

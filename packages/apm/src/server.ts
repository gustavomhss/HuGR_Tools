// hugr-datadog-apm — MCP server with 17 APM tools
// Reuses shared auth, middleware, and Datadog client from @hugr-datadog/shared

import {
  authenticate,
  checkSubscription,
  checkRateLimit,
  handleError,
  ToolExecutionError,
  DatadogClient,
  CacheStore,
  IdResolver,
  validateHints,
} from "@hugr-datadog/shared";
import type { User, Subscription, ToolResult, ToolError } from "@hugr-datadog/shared";
import { TOOL_SCHEMAS, type ToolName } from "./schemas/index.js";
import { TOOL_DESCRIPTIONS, SAFETY_ANNOTATIONS } from "./tools/descriptions.js";

// Tool handlers
import { traceSearchHandler } from "./tools/traceSearch.js";
import { traceDetailHandler } from "./tools/traceDetail.js";
import { apmServiceListHandler } from "./tools/apmServiceList.js";
import { spanAnalysisHandler } from "./tools/spanAnalysis.js";
import { serviceOperationsHandler } from "./tools/serviceOperations.js";
import { traceErrorsHandler } from "./tools/traceErrors.js";
import { latencyBreakdownHandler } from "./tools/latencyBreakdown.js";
import { traceComparisonHandler } from "./tools/traceComparison.js";
import { p99DeepDiveHandler } from "./tools/p99DeepDive.js";
import { traceOutliersHandler } from "./tools/traceOutliers.js";
import { slowDbQueriesHandler } from "./tools/slowDbQueries.js";
import { externalCallsHandler } from "./tools/externalCalls.js";
import { serviceEntrySpansHandler } from "./tools/serviceEntrySpans.js";
import { traceMapHandler } from "./tools/traceMap.js";
import { errorTrackingIssuesHandler } from "./tools/errorTrackingIssues.js";
import { spanMetricsHandler } from "./tools/spanMetrics.js";
import { apmRetentionFiltersHandler } from "./tools/apmRetentionFilters.js";

// Tool handler type
export type ToolHandler = (
  params: Record<string, unknown>,
  ctx: ToolContext,
) => Promise<ToolResult>;

export interface ToolContext {
  user: User;
  subscription: Subscription;
  datadog: DatadogClient;
  cache: CacheStore;
  idResolver: IdResolver;
}

// Tool registry
const toolHandlers = new Map<ToolName, ToolHandler>();

export function registerTool(name: ToolName, handler: ToolHandler): void {
  toolHandlers.set(name, handler);
}

// Register FREE tier tools
registerTool("trace_search", traceSearchHandler);
registerTool("trace_detail", traceDetailHandler);
registerTool("apm_service_list", apmServiceListHandler);

// Register PRO tier tools
registerTool("span_analysis", spanAnalysisHandler);
registerTool("service_operations", serviceOperationsHandler);
registerTool("trace_errors", traceErrorsHandler);
registerTool("latency_breakdown", latencyBreakdownHandler);
registerTool("trace_comparison", traceComparisonHandler);
registerTool("p99_deep_dive", p99DeepDiveHandler);
registerTool("trace_outliers", traceOutliersHandler);
registerTool("slow_db_queries", slowDbQueriesHandler);
registerTool("external_calls", externalCallsHandler);
registerTool("service_entry_spans", serviceEntrySpansHandler);
registerTool("trace_map", traceMapHandler);
registerTool("error_tracking_issues", errorTrackingIssuesHandler);
registerTool("span_metrics", spanMetricsHandler);
registerTool("apm_retention_filters", apmRetentionFiltersHandler);

// Main request handler — middleware chain
export async function handleRequest(
  request: Request,
  env: Record<string, unknown>,
): Promise<Response> {
  if (request.method === "OPTIONS") {
    return corsResponse();
  }

  try {
    const user = authenticate(request, env);
    const subscription = await checkSubscription(user, env);

    const body = (await request.json()) as {
      method?: string;
      params?: { name?: string; arguments?: Record<string, unknown> };
      id?: string | number;
    };

    if (body.method === "initialize") {
      return jsonResponse({
        jsonrpc: "2.0",
        id: body.id,
        result: {
          protocolVersion: "2024-11-05",
          serverInfo: { name: "hugr-datadog-apm", version: "0.1.0" },
          capabilities: { tools: {} },
        },
      });
    }

    if (body.method === "tools/list") {
      return jsonResponse({
        jsonrpc: "2.0",
        id: body.id,
        result: { tools: listTools() },
      });
    }

    if (body.method === "tools/call") {
      const toolName = body.params?.name as ToolName | undefined;
      const toolArgs = body.params?.arguments ?? {};

      if (!toolName || !toolHandlers.has(toolName)) {
        return jsonResponse({
          jsonrpc: "2.0",
          id: body.id,
          error: {
            code: -32601,
            message: `Unknown tool: '${toolName}'. Available: ${[...toolHandlers.keys()].join(", ")}`,
          },
        });
      }

      checkRateLimit(user.id, subscription.tier, toolName);

      const schema = TOOL_SCHEMAS[toolName];
      const parsed = schema.parse(toolArgs);

      const ctx: ToolContext = {
        user,
        subscription,
        datadog: new DatadogClient({ apiKey: user.apiKey, appKey: user.appKey, site: user.ddSite }),
        cache: new CacheStore(),
        idResolver: new IdResolver(),
      };

      const result = await toolHandlers.get(toolName)!(parsed as Record<string, unknown>, ctx);
      result.content = ctx.idResolver.resolveInText(result.content);
      validateHints(result.hints);

      return jsonResponse({
        jsonrpc: "2.0",
        id: body.id,
        result: { content: [{ type: "text", text: result.content }], isError: false },
      });
    }

    return jsonResponse({
      jsonrpc: "2.0",
      id: body.id,
      error: { code: -32601, message: `Method not found: ${body.method}` },
    });
  } catch (error) {
    if (error instanceof ToolExecutionError) {
      const toolError = handleError(error);
      return jsonResponse(
        { jsonrpc: "2.0", id: null, error: { code: -32000, message: toolError.message, data: toolError } },
        errorStatusCode(toolError),
      );
    }

    if (error && typeof error === "object" && "issues" in error) {
      const zodError = error as { issues: Array<{ path: (string | number)[]; message: string }> };
      const details = zodError.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
      return jsonResponse(
        { jsonrpc: "2.0", id: null, error: { code: -32602, message: `Invalid params: ${details}` } },
        400,
      );
    }

    const safeError = handleError(error);
    return jsonResponse(
      { jsonrpc: "2.0", id: null, error: { code: -32603, message: safeError.message, data: safeError } },
      500,
    );
  }
}

function listTools() {
  const tools: Array<{ name: string; description: string; inputSchema: unknown }> = [];
  for (const [name] of toolHandlers) {
    tools.push({ name, description: TOOL_DESCRIPTIONS[name], inputSchema: TOOL_SCHEMAS[name] });
  }
  return tools;
}

function errorStatusCode(error: ToolError): number {
  switch (error.error) {
    case "auth_missing": case "auth_invalid": case "invalid_api_key": case "invalid_app_key": return 401;
    case "tier_restricted": case "forbidden": return 403;
    case "rate_limited": return 429;
    default: return 400;
  }
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization, DD-API-KEY, DD-APP-KEY, DD-SITE",
    },
  });
}

function corsResponse(): Response {
  return new Response(null, {
    status: 204,
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization, DD-API-KEY, DD-APP-KEY, DD-SITE",
      "Access-Control-Max-Age": "86400",
    },
  });
}

// SS-019, SS-020, SS-021: MCP server, tool router, middleware chain
// McpAgent on Cloudflare Workers with Streamable HTTP transport

import { MCP_SERVER_NAME, MCP_SERVER_VERSION } from "./constants.js";
import { authenticate } from "./middleware/auth.js";
import { checkSubscription } from "./middleware/payment.js";
import { checkRateLimit } from "./middleware/rateLimit.js";
import { handleError, ToolExecutionError } from "./formatter/errors.js";
import { TOOL_SCHEMAS, type ToolName } from "./schemas/index.js";
import type { User, Subscription, ToolResult, ToolError } from "./types/index.js";
import { DatadogClient } from "./datadog/client.js";
import { CacheStore } from "./cache/durableObjects.js";
import { IdResolver } from "./formatter/idResolver.js";
import { validateHints } from "./correlator/hintFilter.js";
import { TOOL_DESCRIPTIONS, SAFETY_ANNOTATIONS } from "./tools/descriptions.js";
import { whatChangedHandler } from "./tools/whatChanged.js";
import { serviceHealthHandler } from "./tools/serviceHealth.js";
import { sloStatusHandler } from "./tools/sloStatus.js";
import { deployImpactHandler } from "./tools/deployImpact.js";
import { errorAnalysisHandler } from "./tools/errorAnalysis.js";
import { slowEndpointsHandler } from "./tools/slowEndpoints.js";
import { comparePeriodsHandler } from "./tools/comparePeriods.js";
import { rootCauseHandler } from "./tools/rootCause.js";
import { oncallBriefHandler } from "./tools/oncallBrief.js";
import { incidentTimelineHandler } from "./tools/incidentTimeline.js";
import { dependencyMapHandler } from "./tools/dependencyMap.js";
import { forecastRiskHandler } from "./tools/forecastRisk.js";
import { suggestMonitorsHandler } from "./tools/suggestMonitors.js";
import { detectAnomaliesHandler } from "./tools/detectAnomalies.js";
import { costAnalysisHandler } from "./tools/costAnalysis.js";

// Tool handler function type
export type ToolHandler = (
  params: Record<string, unknown>,
  ctx: ToolContext,
) => Promise<ToolResult>;

// Context passed to every tool handler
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

// Register FREE tier tools (Sprint 2)
registerTool("what_changed", whatChangedHandler);
registerTool("service_health", serviceHealthHandler);
registerTool("slo_status", sloStatusHandler);

// Register PRO tier tools — Batch 1 (Sprint 3)
registerTool("deploy_impact", deployImpactHandler);
registerTool("error_analysis", errorAnalysisHandler);
registerTool("slow_endpoints", slowEndpointsHandler);
registerTool("compare_periods", comparePeriodsHandler);

// Register PRO tier tools — Batch 2 (Sprint 4)
registerTool("root_cause", rootCauseHandler);
registerTool("oncall_brief", oncallBriefHandler);
registerTool("incident_timeline", incidentTimelineHandler);
registerTool("dependency_map", dependencyMapHandler);
registerTool("forecast_risk", forecastRiskHandler);

// Register PRO tier tools — Batch 3 (Sprint 5)
registerTool("suggest_monitors", suggestMonitorsHandler);
registerTool("detect_anomalies", detectAnomaliesHandler);
registerTool("cost_analysis", costAnalysisHandler);

// Main request handler — middleware chain
export async function handleRequest(
  request: Request,
  env: Record<string, unknown>,
): Promise<Response> {
  // CORS (RF-SEC-011)
  if (request.method === "OPTIONS") {
    return corsResponse();
  }

  try {
    // 1. Authenticate (SS-015)
    const user = authenticate(request, env);

    // 2. Check subscription (SS-016)
    const subscription = await checkSubscription(user, env);

    // 3. Parse MCP request
    const body = (await request.json()) as {
      method?: string;
      params?: { name?: string; arguments?: Record<string, unknown> };
      id?: string | number;
    };

    // Handle MCP protocol methods
    if (body.method === "initialize") {
      return jsonResponse({
        jsonrpc: "2.0",
        id: body.id,
        result: {
          protocolVersion: "2024-11-05",
          serverInfo: {
            name: MCP_SERVER_NAME,
            version: MCP_SERVER_VERSION,
          },
          capabilities: {
            tools: {},
          },
        },
      });
    }

    if (body.method === "tools/list") {
      return jsonResponse({
        jsonrpc: "2.0",
        id: body.id,
        result: {
          tools: listTools(),
        },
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

      // 3. Rate limit check (SS-017)
      checkRateLimit(user.id, subscription.tier, toolName);

      // 4. Validate input via Zod schema
      const schema = TOOL_SCHEMAS[toolName];
      const parsed = schema.parse(toolArgs);

      // 5. Execute tool
      const ctx: ToolContext = {
        user,
        subscription,
        datadog: new DatadogClient({ apiKey: user.apiKey, appKey: user.appKey, site: user.ddSite }),
        cache: new CacheStore(),
        idResolver: new IdResolver(),
      };

      const result = await toolHandlers.get(toolName)!(
        parsed as Record<string, unknown>,
        ctx,
      );

      // 6. Resolve UUIDs in output (INV-S007)
      result.content = ctx.idResolver.resolveInText(result.content);

      // 7. Validate hints (INV-S008)
      validateHints(result.hints);

      return jsonResponse({
        jsonrpc: "2.0",
        id: body.id,
        result: {
          content: [{ type: "text", text: result.content }],
          isError: false,
        },
      });
    }

    // Unknown method
    return jsonResponse({
      jsonrpc: "2.0",
      id: body.id,
      error: { code: -32601, message: `Method not found: ${body.method}` },
    });
  } catch (error) {
    if (error instanceof ToolExecutionError) {
      const toolError = handleError(error);
      return jsonResponse(
        {
          jsonrpc: "2.0",
          id: null,
          error: {
            code: -32000,
            message: toolError.message,
            data: toolError,
          },
        },
        errorStatusCode(toolError),
      );
    }

    // Zod validation errors — return param issues clearly
    if (error && typeof error === "object" && "issues" in error) {
      const zodError = error as { issues: Array<{ path: (string | number)[]; message: string }> };
      const details = zodError.issues
        .map((i) => `${i.path.join(".")}: ${i.message}`)
        .join("; ");
      return jsonResponse(
        {
          jsonrpc: "2.0",
          id: null,
          error: {
            code: -32602,
            message: `Invalid params: ${details}`,
            data: {
              error: "invalid_params",
              message: `Invalid params: ${details}`,
              hint: "Check tool parameters. Use tools/list to see the input schema.",
            },
          },
        },
        400,
      );
    }

    // Catch-all — never expose internals (INV-S005)
    const safeError = handleError(error);
    const status = errorStatusCode(safeError);
    return jsonResponse(
      {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32603, message: safeError.message, data: safeError },
      },
      status === 400 ? 500 : status, // Use classified status if meaningful, 500 for truly unknown
    );
  }
}

function listTools(): Array<{
  name: string;
  description: string;
  inputSchema: unknown;
}> {
  const tools: Array<{
    name: string;
    description: string;
    inputSchema: unknown;
  }> = [];

  for (const [name] of toolHandlers) {
    const schema = TOOL_SCHEMAS[name];
    tools.push({
      name,
      description: TOOL_DESCRIPTIONS[name],
      inputSchema: schema,
    });
  }

  return tools;
}

function errorStatusCode(error: ToolError): number {
  switch (error.error) {
    case "auth_missing":
    case "auth_invalid":
    case "invalid_api_key":
    case "invalid_app_key":
      return 401;
    case "tier_restricted":
    case "forbidden":
      return 403;
    case "rate_limited":
      return 429;
    default:
      return 400;
  }
}

function jsonResponse(data: unknown, status: number = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers":
        "Content-Type, Authorization, DD-API-KEY, DD-APP-KEY, DD-SITE",
    },
  });
}

function corsResponse(): Response {
  return new Response(null, {
    status: 204,
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers":
        "Content-Type, Authorization, DD-API-KEY, DD-APP-KEY, DD-SITE",
      "Access-Control-Max-Age": "86400",
    },
  });
}

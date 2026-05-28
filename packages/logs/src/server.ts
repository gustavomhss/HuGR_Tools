// hugr-datadog-logs — MCP server with 18 Log tools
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
import { zodToJsonSchema } from "zod-to-json-schema";

// Tool handlers
import { logSearchHandler } from "./tools/logSearch.js";
import { logTailHandler } from "./tools/logTail.js";
import { logErrorsHandler } from "./tools/logErrors.js";
import { logPatternsHandler } from "./tools/logPatterns.js";
import { logAnomaliesHandler } from "./tools/logAnomalies.js";
import { logAnalyticsHandler } from "./tools/logAnalytics.js";
import { logFacetsHandler } from "./tools/logFacets.js";
import { logVolumeHandler } from "./tools/logVolume.js";
import { logToTraceHandler } from "./tools/logToTrace.js";
import { logIndexesHandler } from "./tools/logIndexes.js";
import { logPipelinesHandler } from "./tools/logPipelines.js";
import { logArchivesHandler } from "./tools/logArchives.js";
import { logArchiveRolesHandler } from "./tools/logArchiveRoles.js";
import { logMetricsHandler } from "./tools/logMetrics.js";
import { logCustomDestinationsHandler } from "./tools/logCustomDestinations.js";
import { logRestrictionQueriesHandler } from "./tools/logRestrictionQueries.js";
import { logRestrictionRolesHandler } from "./tools/logRestrictionRoles.js";
import { logUserRestrictionsHandler } from "./tools/logUserRestrictions.js";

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
registerTool("log_search", logSearchHandler);
registerTool("log_tail", logTailHandler);
registerTool("log_errors", logErrorsHandler);

// Register PRO tier tools
registerTool("log_patterns", logPatternsHandler);
registerTool("log_anomalies", logAnomaliesHandler);
registerTool("log_analytics", logAnalyticsHandler);
registerTool("log_facets", logFacetsHandler);
registerTool("log_volume", logVolumeHandler);
registerTool("log_to_trace", logToTraceHandler);
registerTool("log_indexes", logIndexesHandler);
registerTool("log_pipelines", logPipelinesHandler);
registerTool("log_archives", logArchivesHandler);
registerTool("log_archive_roles", logArchiveRolesHandler);
registerTool("log_metrics", logMetricsHandler);
registerTool("log_custom_destinations", logCustomDestinationsHandler);
registerTool("log_restriction_queries", logRestrictionQueriesHandler);
registerTool("log_restriction_roles", logRestrictionRolesHandler);
registerTool("log_user_restrictions", logUserRestrictionsHandler);

// Main request handler — middleware chain
export async function handleRequest(
  request: Request,
  env: Record<string, unknown>,
): Promise<Response> {
  if (request.method === "OPTIONS") {
    return corsResponse();
  }

  let requestId: string | number | null = null;

  try {
    const user = authenticate(request, env);
    const subscription = await checkSubscription(user, env);

    const body = (await request.json()) as {
      method?: string;
      params?: { name?: string; arguments?: Record<string, unknown> };
      id?: string | number;
    };
    requestId = body.id ?? null;

    if (body.method === "initialize") {
      return jsonResponse({
        jsonrpc: "2.0",
        id: body.id,
        result: {
          protocolVersion: "2024-11-05",
          serverInfo: { name: "hugr-datadog-logs", version: "0.1.0" },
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
        { jsonrpc: "2.0", id: requestId, error: { code: -32000, message: toolError.message, data: toolError } },
        errorStatusCode(toolError),
      );
    }

    if (error && typeof error === "object" && "issues" in error) {
      const zodError = error as { issues: Array<{ path: (string | number)[]; message: string }> };
      const details = zodError.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
      return jsonResponse(
        { jsonrpc: "2.0", id: requestId, error: { code: -32602, message: `Invalid params: ${details}` } },
        400,
      );
    }

    const safeError = handleError(error);
    return jsonResponse(
      { jsonrpc: "2.0", id: requestId, error: { code: -32603, message: safeError.message, data: safeError } },
      500,
    );
  }
}

function listTools() {
  const tools: Array<{ name: string; description: string; inputSchema: unknown; annotations: typeof SAFETY_ANNOTATIONS }> = [];
  for (const [name] of toolHandlers) {
    tools.push({
      name,
      description: TOOL_DESCRIPTIONS[name],
      inputSchema: zodToJsonSchema(TOOL_SCHEMAS[name]),
      annotations: SAFETY_ANNOTATIONS,
    });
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

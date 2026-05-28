// hugr-datadog-monitors — MCP server with 16 Monitor/Downtime/SLO tools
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
import { monitorListHandler } from "./tools/monitorList.js";
import { monitorDetailHandler } from "./tools/monitorDetail.js";
import { monitorGroupsHandler } from "./tools/monitorGroups.js";
import { sloListHandler } from "./tools/sloList.js";
import { monitorNotificationRulesHandler } from "./tools/monitorNotificationRules.js";
import { monitorConfigPoliciesHandler } from "./tools/monitorConfigPolicies.js";
import { monitorTemplatesHandler } from "./tools/monitorTemplates.js";
import { monitorDeletabilityHandler } from "./tools/monitorDeletability.js";
import { downtimeListHandler } from "./tools/downtimeList.js";
import { downtimeDetailHandler } from "./tools/downtimeDetail.js";
import { monitorDowntimesHandler } from "./tools/monitorDowntimes.js";
import { sloDetailHandler } from "./tools/sloDetail.js";
import { sloHistoryHandler } from "./tools/sloHistory.js";
import { sloReportHandler } from "./tools/sloReport.js";
import { sloCorrectionsHandler } from "./tools/sloCorrections.js";
import { sloDeletabilityHandler } from "./tools/sloDeletability.js";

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
registerTool("monitor_list", monitorListHandler);
registerTool("monitor_detail", monitorDetailHandler);
registerTool("monitor_groups", monitorGroupsHandler);
registerTool("slo_list", sloListHandler);

// Register PRO tier tools
registerTool("monitor_notification_rules", monitorNotificationRulesHandler);
registerTool("monitor_config_policies", monitorConfigPoliciesHandler);
registerTool("monitor_templates", monitorTemplatesHandler);
registerTool("monitor_deletability", monitorDeletabilityHandler);
registerTool("downtime_list", downtimeListHandler);
registerTool("downtime_detail", downtimeDetailHandler);
registerTool("monitor_downtimes", monitorDowntimesHandler);
registerTool("slo_detail", sloDetailHandler);
registerTool("slo_history", sloHistoryHandler);
registerTool("slo_report", sloReportHandler);
registerTool("slo_corrections", sloCorrectionsHandler);
registerTool("slo_deletability", sloDeletabilityHandler);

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
          serverInfo: { name: "hugr-datadog-monitors", version: "0.1.0" },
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

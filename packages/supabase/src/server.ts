// Supabase MCP Server — JSON-RPC 2.0
// Auth → Rate Limit → Zod Validation → Tool Execution

import { ZodError } from "zod";
import { MCP_SERVER_NAME, MCP_SERVER_VERSION } from "./constants.js";
import { handleError, ToolExecutionError } from "./formatter/errors.js";
import type { ToolResult, ToolError } from "./types/index.js";
import { SupabaseManagementClient } from "./supabase/client.js";
import { GoTrueAdminClient } from "./supabase/gotrue-client.js";

// HugrUser type — inline to avoid dependency on middleware not yet created
export interface HugrUser {
  id: string;
  tier: string;
  supabaseToken: string;
}

// Tool handler function type
export type ToolHandler = (
  params: Record<string, unknown>,
  ctx: ToolContext,
) => Promise<ToolResult>;

// Context passed to every tool handler
export interface ToolContext {
  supabase: SupabaseManagementClient;
  gotrue?: GoTrueAdminClient;
  user: HugrUser;
}

// Tool registry
const toolHandlers = new Map<string, ToolHandler>();

export function registerTool(name: string, handler: ToolHandler): void {
  toolHandlers.set(name, handler);
}

// Main request handler
export async function handleRequest(
  request: Request,
  env: Record<string, unknown>,
): Promise<Response> {
  // CORS
  if (request.method === "OPTIONS") {
    return corsResponse();
  }

  let requestId: string | number | null = null;

  try {
    // 1. Parse MCP request
    const body = (await request.json()) as {
      method?: string;
      params?: { name?: string; arguments?: Record<string, unknown> };
      id?: string | number;
    };
    requestId = body.id ?? null;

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
      const toolName = body.params?.name;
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

      // Build context
      const supabaseToken = env["SUPABASE_ACCESS_TOKEN"] as string | undefined;
      if (!supabaseToken) {
        throw new ToolExecutionError(
          "auth_failed",
          "SUPABASE_ACCESS_TOKEN not configured.",
          "Set the SUPABASE_ACCESS_TOKEN environment variable with a valid Supabase access token.",
        );
      }

      // Build GoTrue client if project ref and service role key are available
      const projectRef = env["SUPABASE_PROJECT_REF"] as string | undefined;
      const serviceRoleKey = env["SUPABASE_SERVICE_ROLE_KEY"] as string | undefined;
      let gotrue: GoTrueAdminClient | undefined;
      if (projectRef && serviceRoleKey) {
        gotrue = new GoTrueAdminClient({ projectRef, serviceRoleKey });
      }

      const ctx: ToolContext = {
        supabase: new SupabaseManagementClient({ apiToken: supabaseToken }),
        gotrue,
        user: { id: "local", tier: "enterprise", supabaseToken },
      };

      // Execute tool
      const handler = toolHandlers.get(toolName)!;
      const result = await handler(
        toolArgs as Record<string, unknown>,
        ctx,
      );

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
          id: requestId,
          error: {
            code: -32000,
            message: toolError.message,
            data: toolError,
          },
        },
        errorStatusCode(toolError),
      );
    }

    // Zod validation errors
    if (error instanceof ZodError) {
      const details = error.issues
        .map((i) => `${i.path.join(".")}: ${i.message}`)
        .join("; ");
      return jsonResponse(
        {
          jsonrpc: "2.0",
          id: requestId,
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

    // JSON parse errors (invalid request body)
    if (error instanceof SyntaxError) {
      return jsonResponse(
        {
          jsonrpc: "2.0",
          id: requestId,
          error: {
            code: -32700,
            message: "Parse error: invalid JSON in request body.",
            data: {
              error: "parse_error",
              message: "Request body is not valid JSON.",
              hint: "Ensure the request body is valid JSON with Content-Type: application/json.",
            },
          },
        },
        400,
      );
    }

    // Catch-all — never expose internals
    const safeError = handleError(error);
    const status = errorStatusCode(safeError);
    return jsonResponse(
      {
        jsonrpc: "2.0",
        id: requestId,
        error: { code: -32603, message: safeError.message, data: safeError },
      },
      status === 400 ? 500 : status,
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
    tools.push({
      name,
      description: "", // Will be populated when tool descriptions are added
      inputSchema: {},
    });
  }

  return tools;
}

function errorStatusCode(error: ToolError): number {
  switch (error.error) {
    case "auth_missing":
    case "auth_failed":
      return 401;
    case "forbidden":
    case "tier_restricted":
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
        "Content-Type, Authorization",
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
        "Content-Type, Authorization",
      "Access-Control-Max-Age": "86400",
    },
  });
}

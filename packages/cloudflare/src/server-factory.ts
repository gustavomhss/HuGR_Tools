// Server factory — shared MCP JSON-RPC logic for all domain servers.
// Each domain server calls createServer() with its tool registry,
// schemas, and descriptions. The factory returns handleRequest + listTools.

import { ZodError } from "zod";
import { MCP_SERVER_VERSION } from "./constants.js";
import { handleError, ToolExecutionError } from "./formatter/errors.js";
import type { ToolResult, ToolError } from "./types/index.js";
import { CloudflareClient } from "./cloudflare/client.js";
import { authenticate, type HugrUser } from "./middleware/auth.js";
import { checkRateLimit } from "./middleware/rateLimit.js";
import type { ZodType } from "zod";

// Tool handler function type (re-exported for convenience)
export type ToolHandler = (
  params: Record<string, unknown>,
  ctx: ToolContext,
) => Promise<ToolResult>;

// Context passed to every tool handler
export interface ToolContext {
  cloudflare: CloudflareClient;
  user: HugrUser;
}

export interface ServerConfig {
  /** MCP server name, e.g. "hugr-cloudflare-dns" */
  name: string;
  /** Map of tool name -> handler function */
  tools: Record<string, ToolHandler>;
  /** Map of tool name -> Zod schema */
  schemas: Record<string, ZodType>;
  /** Map of tool name -> description string */
  descriptions: Record<string, string>;
}

export interface ServerInstance {
  handleRequest: (request: Request, env: Record<string, unknown>) => Promise<Response>;
  listTools: () => Array<{ name: string; description: string; inputSchema: unknown }>;
}

export function createServer(config: ServerConfig): ServerInstance {
  const { name, tools, schemas, descriptions } = config;

  function listTools(): Array<{
    name: string;
    description: string;
    inputSchema: unknown;
  }> {
    const result: Array<{
      name: string;
      description: string;
      inputSchema: unknown;
    }> = [];

    for (const toolName of Object.keys(tools)) {
      const schema = schemas[toolName];
      const description = descriptions[toolName];
      if (schema && description) {
        result.push({ name: toolName, description, inputSchema: schema });
      }
    }

    return result;
  }

  async function handleRequest(
    request: Request,
    env: Record<string, unknown>,
  ): Promise<Response> {
    // CORS
    if (request.method === "OPTIONS") {
      return corsResponse();
    }

    let requestId: string | number | null = null;

    try {
      // 1. Authenticate (HuGR API key + Cloudflare token)
      const user = authenticate(request, env);

      // 2. Parse MCP request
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
              name,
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

        if (!toolName || !tools[toolName]) {
          return jsonResponse({
            jsonrpc: "2.0",
            id: body.id,
            error: {
              code: -32601,
              message: `Unknown tool: '${toolName}'. Available: ${Object.keys(tools).join(", ")}`,
            },
          });
        }

        // Rate limit + tier check (free users blocked from premium tools)
        checkRateLimit(user.id, user.tier, toolName);

        // Validate input via Zod schema
        const schema = schemas[toolName]!;
        const parsed = schema.parse(toolArgs);

        // Build context
        const ctx: ToolContext = {
          cloudflare: new CloudflareClient({ apiToken: user.cloudflareToken }),
          user,
        };

        // Execute tool
        const result = await tools[toolName]!(
          parsed as Record<string, unknown>,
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

  return { handleRequest, listTools };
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
        "Content-Type, Authorization, CF-API-TOKEN",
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
        "Content-Type, Authorization, CF-API-TOKEN",
      "Access-Control-Max-Age": "86400",
    },
  });
}

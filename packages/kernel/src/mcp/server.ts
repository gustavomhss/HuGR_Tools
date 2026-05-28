// createServer — MCP JSON-RPC lifecycle implementation.
// Lifecycle order: CORS → authenticate → parse JSON-RPC → dispatch →
//   validate → buildProvider → handler → format.

import { ZodError } from "zod";
import type { ServerConfig, ServerInstance } from "./types.js";
import { corsResponse } from "./cors.js";
import { jsonResponse, errorStatusCode } from "./jsonrpc.js";
import { handleError, ToolExecutionError } from "../formatter/errors.js";
import { systemClock } from "../ports/clock.js";
import type { ToolResult } from "../tool/types.js";

// In-memory rate limit store — per-user sliding window.
interface RateLimitEntry {
  count: number;
  windowStart: number;
}
const rateLimitStore = new Map<string, RateLimitEntry>();

function checkRateLimit(
  userId: string,
  windowMs: number,
  maxRequests: number,
): void {
  const now = Date.now();
  const key = `rl:${userId}`;
  let entry = rateLimitStore.get(key);

  if (!entry || now - entry.windowStart >= windowMs) {
    entry = { count: 0, windowStart: now };
    rateLimitStore.set(key, entry);
  }

  if (entry.count >= maxRequests) {
    const resetInMs = entry.windowStart + windowMs - now;
    const resetInSec = Math.ceil(resetInMs / 1000);
    throw new ToolExecutionError(
      "rate_limited",
      `Rate limit exceeded. Resets in ${resetInSec}s.`,
      "Wait before retrying.",
    );
  }

  entry.count++;
}

function errorToToolResult(err: unknown, toolName?: string): ToolResult {
  const toolError = handleError(err);
  const prefix = toolName ? `${toolName}: ` : "";
  return {
    content: `${prefix}Error: ${toolError.message}\nHint: ${toolError.hint}`,
    hints: toolError.hint ? [toolError.hint] : [],
  };
}

export function createServer<TProvider>(
  config: ServerConfig<TProvider>,
): ServerInstance {
  const { name, version, identity, tools, buildProvider, rateLimit, corsHeaders } = config;

  function listTools(): Array<{ name: string; description: string; inputSchema: unknown }> {
    return tools.map((tool) => ({
      name: tool.name,
      description: tool.description,
      inputSchema: tool.schema,
    }));
  }

  async function handleRequest(
    request: Request,
    env: Record<string, unknown>,
  ): Promise<Response> {
    // Step 1: CORS preflight
    if (request.method === "OPTIONS") {
      return corsResponse(corsHeaders);
    }

    let requestId: string | number | null = null;

    try {
      // Step 2: Authenticate
      let user;
      try {
        user = await identity.authenticate(request, env);
      } catch (authErr) {
        const toolError = handleError(authErr);
        const status = errorStatusCode(toolError);
        return jsonResponse(
          {
            jsonrpc: "2.0",
            id: null,
            error: { code: -32000, message: toolError.message, data: toolError },
          },
          status,
          corsHeaders,
        );
      }

      // Step 3: Parse JSON-RPC body
      const body = (await request.json()) as {
        method?: string;
        params?: { name?: string; arguments?: Record<string, unknown> };
        id?: string | number | null;
      };
      requestId = body.id ?? null;

      // Step 4: Dispatch
      if (body.method === "initialize") {
        return jsonResponse(
          {
            jsonrpc: "2.0",
            id: body.id,
            result: {
              protocolVersion: "2024-11-05",
              serverInfo: { name, version },
              capabilities: { tools: {} },
            },
          },
          200,
          corsHeaders,
        );
      }

      if (body.method === "tools/list") {
        return jsonResponse(
          {
            jsonrpc: "2.0",
            id: body.id,
            result: { tools: listTools() },
          },
          200,
          corsHeaders,
        );
      }

      if (body.method === "tools/call") {
        const toolName = body.params?.name;
        const toolArgs = body.params?.arguments ?? {};

        // Step 4 cont: Lookup tool
        const tool = tools.find((t) => t.name === toolName);
        if (!tool) {
          return jsonResponse(
            {
              jsonrpc: "2.0",
              id: body.id,
              error: {
                code: -32601,
                message: `Unknown tool: '${toolName}'. Available: ${tools.map((t) => t.name).join(", ")}`,
              },
            },
            400,
            corsHeaders,
          );
        }

        // Step 6: Tier check
        if (tool.premium === true && user.plan === "free") {
          const toolError = handleError(
            new ToolExecutionError(
              "tier_restricted",
              `Tool '${tool.name}' requires a paid plan.`,
              "Upgrade your plan to access premium tools.",
            ),
          );
          return jsonResponse(
            {
              jsonrpc: "2.0",
              id: body.id,
              error: { code: -32000, message: toolError.message, data: toolError },
            },
            403,
            corsHeaders,
          );
        }

        // Step 7: Rate limit (optional)
        if (rateLimit) {
          checkRateLimit(user.id, rateLimit.windowMs, rateLimit.maxRequests);
        }

        // Step 8: Validate input
        const parsed = tool.schema.parse(toolArgs);

        // Step 9: Build provider
        const provider = buildProvider(user, env);

        // Step 10: Call handler
        let result: ToolResult;
        try {
          result = await tool.handler(parsed as any, {
            user,
            provider,
            clock: systemClock,
            extras: undefined,
          });
        } catch (handlerErr) {
          // Step 11: Graceful degradation — convert handler errors to clean ToolResult
          result = errorToToolResult(handlerErr, tool.name);
        }

        // Step 12: Return result
        return jsonResponse(
          {
            jsonrpc: "2.0",
            id: body.id,
            result: {
              content: [{ type: "text", text: result.content }],
              isError: false,
            },
          },
          200,
          corsHeaders,
        );
      }

      // Unknown method
      return jsonResponse(
        {
          jsonrpc: "2.0",
          id: body.id,
          error: { code: -32601, message: `Method not found: ${body.method}` },
        },
        400,
        corsHeaders,
      );
    } catch (error) {
      // Zod validation errors
      if (error instanceof ZodError) {
        const details = error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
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
          corsHeaders,
        );
      }

      // JSON parse errors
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
          corsHeaders,
        );
      }

      // ToolExecutionError at top level
      if (error instanceof ToolExecutionError) {
        const toolError = handleError(error);
        return jsonResponse(
          {
            jsonrpc: "2.0",
            id: requestId,
            error: { code: -32000, message: toolError.message, data: toolError },
          },
          errorStatusCode(toolError),
          corsHeaders,
        );
      }

      // Catch-all
      const safeError = handleError(error);
      return jsonResponse(
        {
          jsonrpc: "2.0",
          id: requestId,
          error: { code: -32603, message: safeError.message, data: safeError },
        },
        500,
        corsHeaders,
      );
    }
  }

  return { handleRequest, listTools };
}

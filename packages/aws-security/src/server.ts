// AWS Security MCP Server — JSON-RPC 2.0 (AWS SDK)
// Credentials -> Validation -> Tool Execution

import { ZodError } from "zod";
import { MCP_SERVER_NAME, MCP_SERVER_VERSION } from "./constants.js";
import { handleError, ToolExecutionError } from "./formatter/errors.js";
import type { ToolResult, ToolError } from "./types/index.js";
import {
  createGuardDutyClient,
  createSecurityHubClient,
  createWafClient,
  createInspectorClient,
  createKmsClient,
  createSecretsClient,
  type GuardDutyClient,
  type SecurityHubClient,
  type WAFV2Client,
  type Inspector2Client,
  type KMSClient,
  type SecretsManagerClient,
} from "./aws/client.js";

// HugrUser type
export interface HugrUser {
  id: string;
  tier: string;
}

// Tool handler function type
export type ToolHandler = (
  params: Record<string, unknown>,
  ctx: ToolContext,
) => Promise<ToolResult>;

// Context passed to every tool handler
export interface ToolContext {
  guardduty: GuardDutyClient;
  securityhub: SecurityHubClient;
  waf: WAFV2Client;
  inspector: Inspector2Client;
  kms: KMSClient;
  secrets: SecretsManagerClient;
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
  if (request.method === "OPTIONS") {
    return corsResponse();
  }

  let requestId: string | number | null = null;

  try {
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

      const clientConfig = {
        region: env["AWS_REGION"] as string | undefined,
        accessKeyId: env["AWS_ACCESS_KEY_ID"] as string | undefined,
        secretAccessKey: env["AWS_SECRET_ACCESS_KEY"] as string | undefined,
        sessionToken: env["AWS_SESSION_TOKEN"] as string | undefined,
      };

      // Build AWS clients from environment credentials
      const ctx: ToolContext = {
        guardduty: createGuardDutyClient(clientConfig),
        securityhub: createSecurityHubClient(clientConfig),
        waf: createWafClient(clientConfig),
        inspector: createInspectorClient(clientConfig),
        kms: createKmsClient(clientConfig),
        secrets: createSecretsClient(clientConfig),
        user: { id: "local", tier: "enterprise" },
      };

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
      description: "",
      inputSchema: {},
    });
  }

  return tools;
}

function errorStatusCode(error: ToolError): number {
  switch (error.error) {
    case "auth_missing":
    case "auth_failed":
    case "auth_expired":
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

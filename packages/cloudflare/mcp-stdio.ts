#!/usr/bin/env npx tsx
/**
 * Cloudflare MCP Server — stdio transport for Claude Code integration.
 *
 * Usage:
 *   CLOUDFLARE_API_TOKEN=xxx npx tsx mcp-stdio.ts
 *
 * Register with Claude Code:
 *   claude mcp add cloudflare -- npx tsx /path/to/mcp-stdio.ts
 *
 * Env vars:
 *   CLOUDFLARE_API_TOKEN  — Required. Your Cloudflare API token.
 */

import * as readline from "node:readline";
// Importing server.ts triggers all 84 tool registrations via side-effect imports
import { handleRequest } from "./src/server.js";

// stdio MCP transport: read JSON-RPC from stdin, write to stdout
const rl = readline.createInterface({ input: process.stdin });

// Dev mode bypasses HuGR auth — user authenticates directly via CF token
const env: Record<string, unknown> = {
  CLOUDFLARE_API_TOKEN: process.env["CLOUDFLARE_API_TOKEN"] ?? "",
  HUGR_DEV_MODE: "true",
};

rl.on("line", async (line) => {
  if (!line.trim()) return;

  try {
    // Create a fake Request from the JSON-RPC line
    // Dev mode: any Bearer token is accepted as pro user
    const request = new Request("http://localhost/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer stdio-local",
      },
      body: line,
    });

    const response = await handleRequest(request, env);
    const body = await response.text();

    process.stdout.write(body + "\n");
  } catch (err) {
    const error = err as Error;
    process.stdout.write(
      JSON.stringify({
        jsonrpc: "2.0",
        id: null,
        error: { code: -32603, message: error.message },
      }) + "\n",
    );
  }
});

process.stderr.write(`Cloudflare MCP Server running (84 tools, stdio)\n`);

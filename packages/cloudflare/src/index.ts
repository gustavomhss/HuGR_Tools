// @hugr/cloudflare — MCP server for Cloudflare API
// Entry point for Cloudflare Workers

import { handleRequest } from "./server.js";

export default {
  async fetch(
    request: Request,
    env: Record<string, unknown>,
  ): Promise<Response> {
    return handleRequest(request, env);
  },
};

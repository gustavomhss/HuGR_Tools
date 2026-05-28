// hugr-datadog-toolkit — Cloudflare Workers entry point
// Middleware chain: auth → payment → rate limit → route → execute → format

import { handleRequest } from "./server.js";

export default {
  async fetch(request: Request, env: Record<string, unknown>): Promise<Response> {
    return handleRequest(request, env);
  },
};


// hugr-datadog-apm — APM & Traces MCP server
// Placeholder — tools to be implemented in Phase 2

export default {
  async fetch(request: Request, env: Record<string, unknown>): Promise<Response> {
    const { handleRequest } = await import("./server.js");
    return handleRequest(request, env);
  },
};

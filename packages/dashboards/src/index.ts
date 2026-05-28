// hugr-datadog-dashboards — Dashboards & Lists MCP server

export default {
  async fetch(request: Request, env: Record<string, unknown>): Promise<Response> {
    const { handleRequest } = await import("./server.js");
    return handleRequest(request, env);
  },
};

// Entry point for hugr-cf-workers Worker
import { handleRequest } from "../servers/workers.js";

export default {
  async fetch(
    request: Request,
    env: Record<string, unknown>,
  ): Promise<Response> {
    return handleRequest(request, env);
  },
};

// Entry point for hugr-cf-security Worker
import { handleRequest } from "../servers/security.js";

export default {
  async fetch(
    request: Request,
    env: Record<string, unknown>,
  ): Promise<Response> {
    return handleRequest(request, env);
  },
};

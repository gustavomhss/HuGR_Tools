// Entry point for hugr-cf-platform Worker
import { handleRequest } from "../servers/platform.js";

export default {
  async fetch(
    request: Request,
    env: Record<string, unknown>,
  ): Promise<Response> {
    return handleRequest(request, env);
  },
};

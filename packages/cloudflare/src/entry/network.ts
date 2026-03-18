// Entry point for hugr-cf-network Worker
import { handleRequest } from "../servers/network.js";

export default {
  async fetch(
    request: Request,
    env: Record<string, unknown>,
  ): Promise<Response> {
    return handleRequest(request, env);
  },
};

// Entry point for hugr-cf-intel Worker
import { handleRequest } from "../servers/intel.js";

export default {
  async fetch(
    request: Request,
    env: Record<string, unknown>,
  ): Promise<Response> {
    return handleRequest(request, env);
  },
};

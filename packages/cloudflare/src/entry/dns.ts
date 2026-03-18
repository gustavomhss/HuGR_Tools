// Entry point for hugr-cf-dns Worker
import { handleRequest } from "../servers/dns.js";

export default {
  async fetch(
    request: Request,
    env: Record<string, unknown>,
  ): Promise<Response> {
    return handleRequest(request, env);
  },
};

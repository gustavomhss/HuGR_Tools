// Health check endpoint factory for MCP servers.
// GET /healthz → 200 { status, server, version, toolCount, uptime_s }
// GET /healthz?deep=1 → additionally pings buildProvider to surface auth issues.

/** Response shape returned by the /healthz endpoint. */
export interface HealthResponse {
  status: "ok" | "degraded";
  server: string;
  version: string;
  toolCount: number;
  uptime_s: number;
  /** Only present for deep=1 requests. */
  providerPing?: "ok" | "error";
  /** Only present when providerPing is "error". */
  providerError?: string;
}

/** Configuration for `createHealthHandler`. */
export interface HealthHandlerConfig {
  /** Server name, forwarded as-is in the response. */
  name: string;
  /** Server version string. */
  version: string;
  /** Number of tools registered in this server. */
  toolCount: number;
  /**
   * Optional. Called during deep health checks to verify provider reachability.
   * Should throw if the provider is unreachable or misconfigured.
   * @throws any — caught and reported as providerPing="error".
   */
  pingProvider?: () => Promise<void>;
}

/**
 * Creates a Request → Response handler for the `/healthz` path.
 *
 * Wire it into your Worker fetch handler before delegating to `createServer`:
 * ```ts
 * const healthz = createHealthHandler({ name, version, toolCount: tools.length });
 * if (new URL(request.url).pathname === "/healthz") return healthz(request);
 * return server.handleRequest(request, env);
 * ```
 *
 * @param config - Server metadata and optional deep-ping callback.
 * @param startTime - Server start timestamp in ms (default: Date.now() at module load).
 * @returns An async Request handler that always returns 200.
 */
export function createHealthHandler(
  config: HealthHandlerConfig,
  startTime: number = Date.now(),
): (request: Request) => Promise<Response> {
  const { name, version, toolCount, pingProvider } = config;

  return async (request: Request): Promise<Response> => {
    const url = new URL(request.url);
    const deep = url.searchParams.get("deep") === "1";
    const uptime_s = Math.floor((Date.now() - startTime) / 1000);

    const body: HealthResponse = {
      status: "ok",
      server: name,
      version,
      toolCount,
      uptime_s,
    };

    if (deep && pingProvider) {
      try {
        await pingProvider();
        body.providerPing = "ok";
      } catch (err) {
        body.status = "degraded";
        body.providerPing = "error";
        // Sanitize: only expose the message string, never the raw error object.
        body.providerError =
          err instanceof Error ? err.message : "unknown provider error";
      }
    }

    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };
}

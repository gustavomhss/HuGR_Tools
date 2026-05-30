// hugrAuthIdentity — concrete IdentityProvider that delegates to a HuGR /introspect endpoint.
// Swap from inlineJwtIdentity in one line per package server.ts:
//   const identity = hugrAuthIdentity({ introspectUrl: process.env.HUGR_INTROSPECT_URL! });
//
// @example
// ```ts
// import { hugrAuthIdentity } from "@hugr/kernel/identity";
// export const server = createServer({ identity: hugrAuthIdentity({ introspectUrl: env.HUGR_INTROSPECT_URL }), ... });
// ```

import type { IdentityProvider, User, Plan } from "../ports/identity.js";
import { ToolExecutionError } from "../formatter/errors.js";

export interface HugrAuthIdentityConfig {
  /** Required. The the host's /introspect URL. */
  introspectUrl: string;
  /** Optional. Request header carrying the bearer token. Default: "Authorization". */
  headerName?: string;
  /** Optional. Client-side cache TTL for introspect responses in ms. Default: 60_000. Set 0 to disable. */
  cacheTtlMs?: number;
  /** Optional. Timeout for the /introspect HTTP request in ms. Default: 5_000. */
  timeoutMs?: number;
  /** Optional. Custom fetch implementation — useful for tests or DI. Defaults to global fetch. */
  fetch?: typeof fetch;
}

/** Shape of the an /introspect response. */
interface IntrospectResponse {
  active: boolean;
  claims?: {
    client_id: string;
    plan: string;
    scopes?: string[];
    expires_at?: number;
    [key: string]: unknown;
  };
}

interface CacheEntry {
  user: User;
  expiresAt: number;
}

/**
 * Hash a bearer token with SHA-256 before using it as a cache key.
 * Raw tokens must never land in the in-memory cache.
 * Compatible with CF Workers and Node (both expose crypto.subtle).
 */
async function hashBearer(bearer: string): Promise<string> {
  const data = new TextEncoder().encode(bearer);
  const buf = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function parsePlan(value: unknown): Plan {
  if (value === "free" || value === "pro" || value === "team" || value === "enterprise") {
    return value;
  }
  return "free";
}

function parseScopes(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(String);
  if (typeof value === "string" && value.length > 0) return value.split(",").map((s) => s.trim());
  return [];
}

/**
 * Identity provider that delegates authentication to a HuGR auth service /introspect endpoint.
 *
 * @param config - Configuration for the introspect endpoint and optional caching/timeout behaviour.
 * @returns An {@link IdentityProvider} that authenticates asynchronously.
 * @throws ToolExecutionError("auth_missing") when the Authorization header is absent.
 * @throws ToolExecutionError("auth_invalid") when the token is revoked (active: false).
 * @throws ToolExecutionError("auth_failed") on transport errors or unexpected response shapes.
 *
 * @example
 * ```ts
 * // packages/cloudflare/src/server.ts — one-line swap from inlineJwtIdentity:
 * import { hugrAuthIdentity } from "@hugr/kernel/identity";
 * const identity = hugrAuthIdentity({ introspectUrl: env.HUGR_INTROSPECT_URL });
 * export const server = createServer({ name, version, identity, tools, buildProvider });
 * ```
 */
/**
 * Validate `introspectUrl` at construction time.
 * Accepts:
 *   - any https:// URL
 *   - http://localhost[:<port>][/...] (dev-only)
 *   - http://127.0.0.1[:<port>][/...] (dev-only)
 * Throws a plain Error (config-time, before kernel is ready) for everything else.
 */
function validateIntrospectUrl(raw: string): void {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(`hugrAuthIdentity: introspectUrl must be https:// (got: ${raw})`);
  }
  if (parsed.protocol === "https:") return;
  if (
    parsed.protocol === "http:" &&
    (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")
  ) {
    return;
  }
  throw new Error(`hugrAuthIdentity: introspectUrl must be https:// (got: ${parsed.hostname})`);
}

export function hugrAuthIdentity(config: HugrAuthIdentityConfig): IdentityProvider {
  const {
    introspectUrl,
    headerName = "Authorization",
    cacheTtlMs = 60_000,
    timeoutMs = 5_000,
    fetch: fetchFn = fetch,
  } = config;

  // Validate introspectUrl at construction time — must be https:// or http://localhost.
  validateIntrospectUrl(introspectUrl);

  // Simple in-memory cache keyed by bearer token.
  const cache = new Map<string, CacheEntry>();

  return {
    async authenticate(request: Request): Promise<User> {
      // 1. Extract bearer token from the header.
      const headerValue = request.headers.get(headerName);
      if (!headerValue || !headerValue.startsWith("Bearer ") || headerValue.length <= 7) {
        throw new ToolExecutionError(
          "auth_missing",
          "Missing API token.",
          `Include '${headerName}: Bearer <token>' header.`,
        );
      }

      const bearer = headerValue.slice(7);
      const now = Date.now();

      // 2. Cache lookup — return cached User if still valid.
      // Hash the bearer before using it as a cache key so raw tokens
      // never land in the in-memory Map.
      const cacheKey = cacheTtlMs > 0 ? await hashBearer(bearer) : "";
      if (cacheTtlMs > 0) {
        const entry = cache.get(cacheKey);
        if (entry !== undefined && now < entry.expiresAt) {
          return entry.user;
        }
      }

      // 3. POST to /introspect with a timeout signal.
      let response: Response;
      try {
        const controller = new AbortController();
        const timerId = setTimeout(() => controller.abort(), timeoutMs);
        try {
          response = await fetchFn(introspectUrl, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ key: bearer }),
            signal: controller.signal,
          });
        } finally {
          clearTimeout(timerId);
        }
      } catch {
        throw new ToolExecutionError(
          "auth_failed",
          "Authentication service unreachable.",
          "Check that the introspect URL is reachable and retry.",
        );
      }

      // 4. Parse the introspect response body.
      let body: IntrospectResponse;
      try {
        body = (await response.json()) as IntrospectResponse;
      } catch {
        throw new ToolExecutionError(
          "auth_failed",
          "Authentication service returned an unexpected response.",
          "The /introspect endpoint must return JSON.",
        );
      }

      if (!body.active) {
        throw new ToolExecutionError(
          "auth_invalid",
          "Token is invalid or revoked.",
          "Re-authenticate to obtain a valid token.",
        );
      }

      const claims: Record<string, unknown> = body.claims ?? {};
      const id = String(claims["client_id"] ?? "");
      if (!id) {
        throw new ToolExecutionError(
          "auth_failed",
          "Authentication service returned a token without client_id.",
          "The /introspect claims must include client_id.",
        );
      }

      // 5. Map claims → User.
      const plan = parsePlan(claims["plan"]);
      const scopes = parseScopes(claims["scopes"]);
      const expiresAt = typeof claims["expires_at"] === "number" ? claims["expires_at"] : null;

      const user: User = { id, plan, scopes, extras: claims };

      // 6. Store in cache with TTL = min(cacheTtlMs, time-until-claim-expiry).
      // cacheKey is the SHA-256 hash of the bearer — raw tokens never enter the Map.
      if (cacheTtlMs > 0) {
        let cacheExpiry = now + cacheTtlMs;
        if (expiresAt !== null) {
          cacheExpiry = Math.min(cacheExpiry, expiresAt);
        }
        // Only cache if the entry is not already expired by claims.expires_at.
        if (cacheExpiry > now) {
          cache.set(cacheKey, { user, expiresAt: cacheExpiry });
        }
      }

      return user;
    },
  };
}

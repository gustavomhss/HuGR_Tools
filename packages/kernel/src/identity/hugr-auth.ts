// hugrAuthIdentity — concrete IdentityProvider that delegates to a HuGR /introspect endpoint.
// Swap from inlineJwtIdentity in one line per package server.ts. On CF Workers, `env` is
// NOT available at module top-level, so the introspect URL is resolved lazily from
// `env.HUGR_INTROSPECT_URL` inside authenticate (env is passed in by the kernel):
//   const identity = hugrAuthIdentity();                 // reads env.HUGR_INTROSPECT_URL
//   const identity = hugrAuthIdentity({ introspectUrl }); // or pin it explicitly (Node/tests)
//
// @example
// ```ts
// import { hugrAuthIdentity } from "@hugr/kernel/identity";
// const identity = hugrAuthIdentity({ headerName: "Authorization" });
// export const server = createServer({ identity, name, version, tools, buildProvider });
// // wrangler.toml: [vars] HUGR_INTROSPECT_URL = "https://auth.hugr.dev/introspect"
// ```

import type { IdentityProvider, User, Plan } from "../ports/identity.js";
import { ToolExecutionError } from "../formatter/errors.js";
import { verifyHs256 } from "./hmac.js";
import type { ImportedCryptoKey } from "./rs256.js";
import { importRs256PublicKey, verifyRs256 } from "./rs256.js";

export interface HugrAuthIdentityConfig {
  /**
   * The the host's /introspect URL. Optional: when omitted, it is resolved lazily
   * from `env.HUGR_INTROSPECT_URL` at authenticate time. This is the correct mode
   * for CF Workers, where `env` is not available at module top-level (construction).
   * When provided, it is validated at construction; when resolved from env, it is
   * validated on first use.
   */
  introspectUrl?: string;
  /** Optional. Request header carrying the bearer token. Default: "Authorization". */
  headerName?: string;
  /**
   * Optional. If set, this header is extracted from the request and merged into
   * `user.extras.providerToken` — preserving the per-request provider-token flow
   * that some workers (e.g. cloudflare's CF-API-TOKEN) rely on in buildProvider.
   */
  providerTokenHeader?: string;
  /**
   * Optional. A list of request header names extracted per-request into
   * `user.extras.providerHeaders` (a `Record<headerName, value>`, only the headers
   * that were present). This is the multi-credential BYOK path — e.g. Datadog needs
   * DD-API-KEY + DD-APPLICATION-KEY (+ DD-SITE), AWS needs its SigV4 set — which a
   * single `providerTokenHeader` cannot carry. Like providerToken, it is request-scoped
   * and never cached.
   */
  providerHeaders?: string[];
  /** Optional. Env key holding the introspect URL when `introspectUrl` is omitted. Default: "HUGR_INTROSPECT_URL". */
  introspectUrlEnvKey?: string;
  /**
   * Optional. Env key holding a shared HMAC secret. When that env var is set, the
   * worker verifies bearers as HS256 JWTs locally (no /introspect call) — unforgeable
   * and usable before the the host endpoint exists. Default: "HUGR_INLINE_HMAC_SECRET".
   */
  hmacSecretEnvKey?: string;
  /**
   * Optional. Env key holding an RS256 (asymmetric) SPKI **public** key in PEM form.
   * When that env var is set, the worker verifies bearers as RS256 JWTs locally (no
   * /introspect call) using only the public key — the signer (the host) alone holds the
   * private key. This eliminates the single-shared-HMAC blast radius: compromising a
   * worker leaks a public key, which cannot forge tokens. RS256 takes precedence over
   * HMAC when both are configured. Default: "HUGR_INLINE_RS256_PUBLIC_KEY".
   */
  rs256PublicKeyEnvKey?: string;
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

export function hugrAuthIdentity(config: HugrAuthIdentityConfig = {}): IdentityProvider {
  const {
    introspectUrl,
    headerName = "Authorization",
    providerTokenHeader,
    providerHeaders,
    introspectUrlEnvKey = "HUGR_INTROSPECT_URL",
    hmacSecretEnvKey = "HUGR_INLINE_HMAC_SECRET",
    rs256PublicKeyEnvKey = "HUGR_INLINE_RS256_PUBLIC_KEY",
    cacheTtlMs = 60_000,
    timeoutMs = 5_000,
  } = config;

  // Resolve fetch lazily at call time, not at construction. Capturing the global
  // `fetch` here would freeze a stale reference (breaks test stubbing, and on CF
  // Workers the request-scoped fetch must be used). An explicit config.fetch wins.
  const fetchFn: typeof fetch =
    config.fetch ?? ((input, init) => fetch(input, init));

  // When introspectUrl is supplied at construction, validate it eagerly (it must be
  // https:// or http://localhost). When omitted, it is resolved from env on first use.
  if (introspectUrl !== undefined) {
    validateIntrospectUrl(introspectUrl);
  }

  // Memoised URL resolved from env (validated once). Null until first lazy resolution.
  let resolvedFromEnv: string | null = null;

  /**
   * Resolve the introspect URL: prefer the construction-time value, otherwise read it
   * from `env[introspectUrlEnvKey]` and validate it once. Returns `null` when no URL is
   * configured (so the caller can decide the right fail-closed error) — but a URL that
   * IS present yet malformed still throws (a worker misconfiguration). Never falls back
   * to an insecure default.
   */
  function tryResolveIntrospectUrl(env: Record<string, unknown>): string | null {
    if (introspectUrl !== undefined) return introspectUrl;
    if (resolvedFromEnv !== null) return resolvedFromEnv;
    const fromEnv = env[introspectUrlEnvKey];
    if (typeof fromEnv !== "string" || fromEnv.length === 0) return null;
    validateIntrospectUrl(fromEnv);
    resolvedFromEnv = fromEnv;
    return fromEnv;
  }

  // Memoised RS256 verifying key, imported once from the PEM in env on first use.
  // Keyed by the PEM string so a key rotation (new PEM in env) is picked up automatically.
  let rs256Key: { pem: string; key: Promise<ImportedCryptoKey> } | null = null;
  function resolveRs256Key(pem: string): Promise<ImportedCryptoKey> {
    if (rs256Key === null || rs256Key.pem !== pem) {
      rs256Key = { pem, key: importRs256PublicKey(pem) };
    }
    return rs256Key.key;
  }

  // Simple in-memory cache keyed by bearer token.
  const cache = new Map<string, CacheEntry>();

  return {
    async authenticate(request: Request, env: Record<string, unknown> = {}): Promise<User> {
      // 1. Extract bearer token from the header (common to both auth modes).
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

      // Per-request provider token (e.g. CF-API-TOKEN). It is request-scoped, so it is
      // merged onto the returned User on every call and never stored in the cache.
      const providerToken = providerTokenHeader
        ? (request.headers.get(providerTokenHeader) ?? undefined)
        : undefined;
      // Multi-credential BYOK: copy each configured header that is PRESENT into a map.
      // Absent headers are simply omitted, so buildProvider can fail closed on what it needs.
      const providerHeaderMap: Record<string, string> = {};
      if (providerHeaders) {
        for (const name of providerHeaders) {
          const v = request.headers.get(name);
          if (v !== null) providerHeaderMap[name] = v;
        }
      }
      const withProviderToken = (u: User): User => {
        if (providerTokenHeader === undefined && providerHeaders === undefined) return u;
        const extras: Record<string, unknown> = { ...u.extras };
        if (providerTokenHeader !== undefined) extras.providerToken = providerToken;
        if (providerHeaders !== undefined) extras.providerHeaders = providerHeaderMap;
        return { ...u, extras };
      };

      // Verifiers are tried strongest-first: RS256 → HMAC → introspect. A token that a
      // CONFIGURED local verifier rejects FALLS THROUGH to the next one — this is what
      // makes a zero-downtime RS256 migration possible (a worker may hold both the public
      // key and the HMAC secret during rollout; RS256 tokens verify via RS256, legacy
      // HS256 tokens via HMAC). `localRejection` records that a token WAS presented and
      // rejected by every local verifier, so if none accept it we return auth_invalid
      // (the token is bad), not auth_failed (nothing configured). A valid token returns
      // immediately and never reaches a weaker verifier — no downgrade.
      let localRejection: ToolExecutionError | null = null;

      // Mode A1 — RS256 asymmetric local verify. When an SPKI public key is configured,
      // verify the bearer's RS256 signature locally (no network) with only the PUBLIC key.
      // A worker can verify but not forge, so a compromised worker cannot mint tokens for
      // all 37 workers — the prod-grade replacement for the shared HMAC.
      const rs256PublicKey = env[rs256PublicKeyEnvKey];
      if (typeof rs256PublicKey === "string" && rs256PublicKey.length > 0) {
        let key: ImportedCryptoKey;
        try {
          key = await resolveRs256Key(rs256PublicKey);
        } catch {
          // A malformed PEM is a worker misconfiguration, not a client error — fail closed.
          throw new ToolExecutionError(
            "auth_failed",
            "Authentication is not configured correctly.",
            `${rs256PublicKeyEnvKey} must be a valid SPKI public key in PEM form.`,
          );
        }
        const claims = await verifyRs256(bearer, key);
        if (claims !== null && !(claims.expiresAt !== null && now >= claims.expiresAt)) {
          return withProviderToken({
            id: claims.id,
            plan: claims.plan,
            scopes: claims.scopes,
            extras: claims.raw,
          });
        }
        localRejection = new ToolExecutionError(
          "auth_invalid",
          claims === null ? "Invalid token signature." : "Token expired.",
          "Present a valid, unexpired token.",
        );
        // fall through to the next configured verifier
      }

      // Mode A2 — HMAC local verify. When a shared secret is configured, verify the
      // bearer's HS256 signature locally (no network) instead of calling /introspect.
      // Unforgeable, and usable before the the host endpoint exists. Takes precedence
      // over introspect, but is superseded by RS256 above.
      const hmacSecret = env[hmacSecretEnvKey];
      if (typeof hmacSecret === "string" && hmacSecret.length > 0) {
        const claims = await verifyHs256(bearer, hmacSecret);
        if (claims !== null && !(claims.expiresAt !== null && now >= claims.expiresAt)) {
          return withProviderToken({
            id: claims.id,
            plan: claims.plan,
            scopes: claims.scopes,
            extras: claims.raw,
          });
        }
        // Keep the strongest verifier's rejection reason if RS256 already set one.
        localRejection ??= new ToolExecutionError(
          "auth_invalid",
          claims === null ? "Invalid token signature." : "Token expired.",
          "Present a valid, unexpired token.",
        );
        // fall through to introspect
      }

      // Mode B — an /introspect. If no introspect URL is configured, decide the
      // final fail-closed error: a token rejected by the local verifiers above is
      // auth_invalid (the token is bad); nothing configured at all is auth_failed.
      const resolvedUrl = tryResolveIntrospectUrl(env);
      if (resolvedUrl === null) {
        if (localRejection) throw localRejection;
        throw new ToolExecutionError(
          "auth_failed",
          "Authentication is not configured.",
          `Set ${rs256PublicKeyEnvKey}, ${hmacSecretEnvKey}, or ${introspectUrlEnvKey} for this worker.`,
        );
      }

      // 2. Cache lookup — return cached User if still valid.
      // Hash the bearer before using it as a cache key so raw tokens
      // never land in the in-memory Map.
      const cacheKey = cacheTtlMs > 0 ? await hashBearer(bearer) : "";
      if (cacheTtlMs > 0) {
        const entry = cache.get(cacheKey);
        if (entry !== undefined && now < entry.expiresAt) {
          return withProviderToken(entry.user);
        }
      }

      // 3. POST to /introspect with a timeout signal.
      let response: Response;
      try {
        const controller = new AbortController();
        const timerId = setTimeout(() => controller.abort(), timeoutMs);
        try {
          response = await fetchFn(resolvedUrl, {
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
        // The cached User holds claims only — the request-scoped providerToken is
        // merged on return, never persisted.
        if (cacheExpiry > now) {
          cache.set(cacheKey, { user, expiresAt: cacheExpiry });
        }
      }

      return withProviderToken(user);
    },
  };
}

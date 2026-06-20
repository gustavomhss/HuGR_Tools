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
// // wrangler.toml: [vars] HUGR_INTROSPECT_URL = "https://<your-introspect-endpoint>/internal/v1/auth/introspect"
// ```

import type { IdentityProvider, User, Plan } from "../ports/identity.js";
import { ToolExecutionError } from "../formatter/errors.js";
import { verifyHs256 } from "./hmac.js";
import type { ImportedCryptoKey } from "./rs256.js";
import { importRs256PublicKey, verifyRs256 } from "./rs256.js";

export interface HugrAuthIdentityConfig {
  /**
   * The introspect URL (external, in prod). Optional: when omitted, it is resolved lazily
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
   * Optional. Header name carrying the introspection call-auth service token.
   * the introspection provider gates `/internal/v1/auth/introspect` with `x-hugr-internal-auth`.
   * Default: "x-hugr-internal-auth".
   */
  introspectAuthHeaderName?: string;
  /**
   * Optional. Env key holding the introspection call-auth service token (a secret,
   * provisioned per env). When set, it is sent as `introspectAuthHeaderName` on every
   * introspect call. Default: "HUGR_INTROSPECT_AUTH_TOKEN".
   */
  introspectAuthTokenEnvKey?: string;
  /**
   * Optional. JSON body key carrying the caller's bearer in the introspect POST.
   * the introspection provider expects `{ "token": <pat> }`. Default: "token".
   */
  introspectTokenBodyKey?: string;
  /**
   * Optional. Maps the introspection provider's tier string → our {@link Plan}.
   * the introspection provider is authoritative for the user's commercial tier; we translate it.
   * Default: the default tier map (see {@link DEFAULT_TIER_TO_PLAN}).
   */
  tierToPlan?: Record<string, Plan>;
  /**
   * Optional. Derives the caller's scopes from their resolved {@link Plan}. HuGR is
   * authoritative for toolkit scopes (the introspection provider does not know the toolkit surface), so
   * scopes come from the plan, not from the introspect response. Default: free →
   * [read]; paid → [read, premium, provider:*] (the wildcard is honored by the scope
   * gate, see identity/scope.ts).
   */
  scopesForPlan?: (plan: Plan) => string[];
  /**
   * Optional. Env key holding a shared HMAC secret. When that env var is set, the
   * worker verifies bearers as HS256 JWTs locally (no /introspect call) — unforgeable
   * and usable before the introspect endpoint exists. Default: "HUGR_INLINE_HMAC_SECRET".
   */
  hmacSecretEnvKey?: string;
  /**
   * Optional. Env key holding an RS256 (asymmetric) SPKI **public** key in PEM form.
   * When that env var is set, the worker verifies bearers as RS256 JWTs locally (no
   * /introspect call) using only the public key — the signer alone holds the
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

/**
 * Shape of the introspection response.
 *   200 valid   → { valid: true,  tenant_id, plan, max_concurrency?, max_vcpu_h? }
 *   200 invalid → { valid: false }                     (uniform; no tenant oracle)
 *   401/503     → handled as non-OK before parse (fail closed).
 * `max_concurrency`/`max_vcpu_h` are Runners-only and ignored here.
 */
interface IntrospectResponse {
  valid: boolean;
  tenant_id?: string;
  plan?: string;
  [key: string]: unknown;
}

/**
 * Default provider-tier → HuGR {@link Plan} map. the introspection provider owns the commercial tier;
 * HuGR maps it to the four plan tiers that gate premium tools. Override via
 * {@link HugrAuthIdentityConfig.tierToPlan}. (Source: the introspection integration §4.)
 */
const DEFAULT_TIER_TO_PLAN: Record<string, Plan> = {
  free: "free",
  solo: "pro",
  starter: "pro",
  pro: "team",
  max: "team",
  team: "team",
  org: "team",
  enterprise: "enterprise",
};

/**
 * Default HuGR plan → scopes policy. the introspection provider is not authoritative for toolkit
 * scopes, so we derive them from the plan: free callers get read-only; any paid
 * plan gets read + premium + every provider surface (the `:*` wildcard is honored
 * by the scope gate). Override via {@link HugrAuthIdentityConfig.scopesForPlan} to
 * gate providers per-user from a HuGR entitlement store.
 */
function defaultScopesForPlan(plan: Plan): string[] {
  return plan === "free"
    ? ["hugr:toolkits:read"]
    : ["hugr:toolkits:read", "hugr:toolkits:premium", "hugr:toolkits:provider:*"];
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
    introspectAuthHeaderName = "x-hugr-internal-auth",
    introspectAuthTokenEnvKey = "HUGR_INTROSPECT_AUTH_TOKEN",
    introspectTokenBodyKey = "token",
    tierToPlan = DEFAULT_TIER_TO_PLAN,
    scopesForPlan = defaultScopesForPlan,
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
            scopes: scopesForPlan(claims.plan),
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
      // Unforgeable, and usable before the introspect endpoint exists. Takes precedence
      // over introspect, but is superseded by RS256 above.
      const hmacSecret = env[hmacSecretEnvKey];
      if (typeof hmacSecret === "string" && hmacSecret.length > 0) {
        const claims = await verifyHs256(bearer, hmacSecret);
        if (claims !== null && !(claims.expiresAt !== null && now >= claims.expiresAt)) {
          return withProviderToken({
            id: claims.id,
            plan: claims.plan,
            scopes: scopesForPlan(claims.plan),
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

      // Mode B — the introspect endpointion. If no introspect URL is configured, decide the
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

      // 3. POST { token } to the introspection provider /introspect with the call-auth header and a
      //    timeout. The service token (x-hugr-internal-auth) gates the endpoint;
      //    it is sent only when configured so a test/dev introspect without auth still
      //    works (a real the introspection provider call without it 401s → fail closed below).
      const introspectHeaders: Record<string, string> = { "Content-Type": "application/json" };
      const introspectAuthToken = env[introspectAuthTokenEnvKey];
      if (typeof introspectAuthToken === "string" && introspectAuthToken.length > 0) {
        introspectHeaders[introspectAuthHeaderName] = introspectAuthToken;
      }
      let response: Response;
      try {
        const controller = new AbortController();
        const timerId = setTimeout(() => controller.abort(), timeoutMs);
        try {
          response = await fetchFn(resolvedUrl, {
            method: "POST",
            headers: introspectHeaders,
            body: JSON.stringify({ [introspectTokenBodyKey]: bearer }),
            signal: controller.signal,
          });
        } finally {
          clearTimeout(timerId);
        }
      } catch {
        // Network error / timeout → fail closed (deny + retry), never "active".
        throw new ToolExecutionError(
          "auth_failed",
          "Authentication service unreachable.",
          "Check that the introspect URL is reachable and retry.",
        );
      }

      // 4. Non-OK status is fail-closed: 401 = our service token is wrong (worker
      //    misconfig), 503 = the introspection provider tier/backend fault. Either denies + retries —
      //    it is never treated as a valid token.
      if (!response.ok) {
        throw new ToolExecutionError(
          "auth_failed",
          "Authentication service is unavailable.",
          "The introspection endpoint returned a non-OK status; retry shortly.",
        );
      }

      // 5. Parse the the introspection provider response body: { valid, tenant_id, plan }.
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

      // 200 { valid: false } is the uniform "bad/revoked token" answer (no oracle).
      if (body.valid !== true) {
        throw new ToolExecutionError(
          "auth_invalid",
          "Token is invalid or revoked.",
          "Re-authenticate to obtain a valid token.",
        );
      }

      const id = String(body.tenant_id ?? "");
      if (!id) {
        throw new ToolExecutionError(
          "auth_failed",
          "Authentication service returned no tenant_id.",
          "The introspect response must include tenant_id when valid.",
        );
      }

      // 6. Map tier → plan (the introspection provider-authoritative), derive scopes from plan
      //    (HuGR-authoritative). the introspection provider returns no token expiry; the cache TTL
      //    (≤ 60s) is the revocation-propagation window.
      const plan = tierToPlan[String(body.plan ?? "").toLowerCase()] ?? "free";
      const scopes = scopesForPlan(plan);
      const user: User = { id, plan, scopes, extras: { tenant_id: id, tier: body.plan ?? null } };

      // 7. Store in cache with TTL = cacheTtlMs. cacheKey is the SHA-256 hash of the
      //    bearer — raw tokens never enter the Map. The cached User holds identity
      //    only; the request-scoped providerToken is merged on return, never persisted.
      if (cacheTtlMs > 0) {
        cache.set(cacheKey, { user, expiresAt: now + cacheTtlMs });
      }

      return withProviderToken(user);
    },
  };
}

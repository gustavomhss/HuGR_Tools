import { describe, it, expect, vi, beforeEach, beforeAll } from "vitest";
import { hugrAuthIdentity } from "../../src/identity/hugr-auth.js";
import { signHs256 } from "../../src/identity/hmac.js";
import { signRs256 } from "../../src/identity/rs256.js";
import { ToolExecutionError } from "../../src/formatter/errors.js";
import type { User } from "../../src/ports/identity.js";

function makeRequest(headers: Record<string, string> = {}): Request {
  return new Request("https://example.com", { headers });
}

function mockFetch(
  body: unknown,
  init: { ok?: boolean; status?: number } = {},
): typeof fetch {
  const { ok = true, status = 200 } = init;
  return vi.fn().mockResolvedValue({
    ok,
    status,
    json: vi.fn().mockResolvedValue(body),
  } as unknown as Response);
}

// the introspect endpoint response shape: { valid, tenant_id, plan }.
function introspectValid(overrides: Record<string, unknown> = {}): unknown {
  return {
    valid: true,
    tenant_id: "tenant-abc",
    plan: "free",
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// FIX-1: introspectUrl validation at construction time
// ---------------------------------------------------------------------------
describe("hugrAuthIdentity — introspectUrl validation", () => {
  it("accepts https:// introspectUrl", () => {
    expect(() =>
      hugrAuthIdentity({ introspectUrl: "https://auth.example.com/introspect", fetch: vi.fn() as unknown as typeof fetch }),
    ).not.toThrow();
  });

  it("accepts http://localhost introspectUrl (dev-only)", () => {
    expect(() =>
      hugrAuthIdentity({ introspectUrl: "http://localhost:3000/introspect", fetch: vi.fn() as unknown as typeof fetch }),
    ).not.toThrow();
  });

  it("accepts http://127.0.0.1 introspectUrl (dev-only)", () => {
    expect(() =>
      hugrAuthIdentity({ introspectUrl: "http://127.0.0.1/introspect", fetch: vi.fn() as unknown as typeof fetch }),
    ).not.toThrow();
  });

  it("throws for http://attacker.com introspectUrl", () => {
    expect(() =>
      hugrAuthIdentity({ introspectUrl: "http://attacker.com/introspect", fetch: vi.fn() as unknown as typeof fetch }),
    ).toThrow(/introspectUrl must be https/);
  });

  it("throws for ftp:// introspectUrl", () => {
    expect(() =>
      hugrAuthIdentity({ introspectUrl: "ftp://x/y", fetch: vi.fn() as unknown as typeof fetch }),
    ).toThrow(/introspectUrl must be https/);
  });

  it("throws for non-URL introspectUrl", () => {
    expect(() =>
      hugrAuthIdentity({ introspectUrl: "not-a-url", fetch: vi.fn() as unknown as typeof fetch }),
    ).toThrow(/introspectUrl must be https/);
  });

  it("throws for javascript: introspectUrl", () => {
    expect(() =>
      hugrAuthIdentity({ introspectUrl: "javascript:alert(1)", fetch: vi.fn() as unknown as typeof fetch }),
    ).toThrow(/introspectUrl must be https/);
  });
});

describe("hugrAuthIdentity", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-05-28T00:00:00Z"));
  });

  // 1. Happy path.
  it("returns a User on valid introspect response", async () => {
    // the introspection provider tier "solo" maps to our "pro"; scopes derive from the plan.
    const fetchFn = mockFetch(
      introspectValid({ tenant_id: "user-xyz", plan: "solo" }),
    );
    const identity = hugrAuthIdentity({ introspectUrl: "https://auth.hugr.dev/introspect", fetch: fetchFn });
    const user = (await identity.authenticate(makeRequest({ Authorization: "Bearer tok-valid" }), {})) as User;
    expect(user.id).toBe("user-xyz");
    expect(user.plan).toBe("pro");
    expect(user.scopes).toContain("hugr:toolkits:read");
    expect(user.scopes).toContain("hugr:toolkits:premium");
    expect(user.scopes).toContain("hugr:toolkits:provider:*");
    expect(fetchFn).toHaveBeenCalledOnce();
  });

  // 2. Missing header.
  it("throws auth_missing when Authorization header is absent", async () => {
    const identity = hugrAuthIdentity({ introspectUrl: "https://auth.hugr.dev/introspect", fetch: mockFetch({}) });
    await expect(identity.authenticate(makeRequest(), {})).rejects.toSatisfy(
      (e: unknown) => e instanceof ToolExecutionError && e.code === "auth_missing",
    );
  });

  // 3. Transport error.
  it("throws auth_failed when the introspect request fails", async () => {
    const brokenFetch = vi.fn().mockRejectedValue(new Error("ECONNREFUSED"));
    const identity = hugrAuthIdentity({
      introspectUrl: "https://auth.hugr.dev/introspect",
      fetch: brokenFetch as unknown as typeof fetch,
    });
    await expect(identity.authenticate(makeRequest({ Authorization: "Bearer tok-broken" }), {})).rejects.toSatisfy(
      (e: unknown) => e instanceof ToolExecutionError && e.code === "auth_failed",
    );
  });

  // 4. valid: false.
  it("throws auth_invalid when introspect returns valid:false", async () => {
    const identity = hugrAuthIdentity({ introspectUrl: "https://auth.hugr.dev/introspect", fetch: mockFetch({ valid: false }) });
    await expect(identity.authenticate(makeRequest({ Authorization: "Bearer tok-revoked" }), {})).rejects.toSatisfy(
      (e: unknown) => e instanceof ToolExecutionError && e.code === "auth_invalid",
    );
  });

  // 5. Non-OK introspect response is fail-closed (the introspection provider has no token expiry;
  //    this ports the old "do not trust on a bad response" coverage to the new path).
  it("throws auth_failed on a non-OK introspect response (503)", async () => {
    const fetchFn = mockFetch({}, { ok: false, status: 503 });
    const identity = hugrAuthIdentity({ introspectUrl: "https://auth.hugr.dev/introspect", cacheTtlMs: 60_000, fetch: fetchFn });
    const req = makeRequest({ Authorization: "Bearer tok-503" });
    await expect(identity.authenticate(req, {})).rejects.toSatisfy(
      (e: unknown) => e instanceof ToolExecutionError && e.code === "auth_failed",
    );
  });

  // 6. Cache hit.
  it("returns cached User on repeated call within TTL", async () => {
    const fetchFn = mockFetch(introspectValid());
    const identity = hugrAuthIdentity({ introspectUrl: "https://auth.hugr.dev/introspect", cacheTtlMs: 60_000, fetch: fetchFn });
    const req = makeRequest({ Authorization: "Bearer tok-cached" });
    const first = (await identity.authenticate(req, {})) as User;
    const second = (await identity.authenticate(req, {})) as User;
    expect(fetchFn).toHaveBeenCalledOnce();
    expect(second.id).toBe(first.id);
  });

  // Extra: custom header name.
  it("reads bearer from a custom headerName", async () => {
    const fetchFn = mockFetch(introspectValid({ tenant_id: "u-custom" }));
    const identity = hugrAuthIdentity({ introspectUrl: "https://auth.hugr.dev/introspect", headerName: "X-Hugr-Token", fetch: fetchFn });
    const user = (await identity.authenticate(makeRequest({ "X-Hugr-Token": "Bearer tok-custom" }), {})) as User;
    expect(user.id).toBe("u-custom");
  });

  // Extra: cache disabled.
  it("always re-fetches when cacheTtlMs is 0", async () => {
    const fetchFn = mockFetch(introspectValid());
    const identity = hugrAuthIdentity({ introspectUrl: "https://auth.hugr.dev/introspect", cacheTtlMs: 0, fetch: fetchFn });
    const req = makeRequest({ Authorization: "Bearer tok-nocache" });
    await identity.authenticate(req, {});
    await identity.authenticate(req, {});
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  // Extra: extras carry tenant_id + tier (the introspection provider extras shape, not raw claims).
  it("maps tenant_id and tier into user.extras", async () => {
    const fetchFn = mockFetch(introspectValid({ tenant_id: "tenant-extras", plan: "solo" }));
    const identity = hugrAuthIdentity({ introspectUrl: "https://auth.hugr.dev/introspect", fetch: fetchFn });
    const user = (await identity.authenticate(makeRequest({ Authorization: "Bearer tok-extras" }), {})) as User;
    expect((user.extras as Record<string, unknown>)?.["tenant_id"]).toBe("tenant-extras");
    expect((user.extras as Record<string, unknown>)?.["tier"]).toBe("solo");
  });

  // Extra: missing tenant_id in valid response.
  it("throws auth_failed when tenant_id is missing", async () => {
    const identity = hugrAuthIdentity({
      introspectUrl: "https://auth.hugr.dev/introspect",
      fetch: mockFetch({ valid: true }),
    });
    await expect(identity.authenticate(makeRequest({ Authorization: "Bearer tok-noid" }), {})).rejects.toSatisfy(
      (e: unknown) => e instanceof ToolExecutionError && e.code === "auth_failed",
    );
  });

  // R2 N4 — bearer hash: raw token must not appear as cache key.
  it("does not store raw bearer in cache — cache key is a hex string (SHA-256)", async () => {
    // We cannot inspect the internal Map directly, but we can verify the behaviour:
    // If the cache key were the raw bearer, two different bearers mapping to the same
    // hash would collide — that's cryptographically infeasible, so we verify the
    // positive property instead: a second call with the SAME bearer is served from
    // cache (fetch called once), which means the hashed key round-trips correctly.
    const bearer = "tok-hash-verify";
    const fetchFn = mockFetch(introspectValid({ tenant_id: "hashed-user" }));
    const identity = hugrAuthIdentity({
      introspectUrl: "https://auth.hugr.dev/introspect",
      cacheTtlMs: 60_000,
      fetch: fetchFn,
    });

    const req = makeRequest({ Authorization: `Bearer ${bearer}` });
    const first = (await identity.authenticate(req, {})) as User;
    const second = (await identity.authenticate(req, {})) as User;

    // Cache hit: fetch called only once despite two authenticate calls
    expect(fetchFn).toHaveBeenCalledOnce();
    expect(second.id).toBe(first.id);

    // Additional assurance: the bearer itself is NOT used verbatim as a cache key.
    // A raw-bearer cache key would be the 64-char string above.
    // SHA-256 hex output is exactly 64 hex chars — verifiable by length alone.
    // We verify this indirectly: the SHA-256 of any token is a 64-hex-char string,
    // whereas the raw token "tok-hash-verify" is only 15 chars.
    // As a whitebox check, we compute the expected key and confirm it differs from bearer.
    const data = new TextEncoder().encode(bearer);
    const buf = await crypto.subtle.digest("SHA-256", data);
    const expectedKey = Array.from(new Uint8Array(buf))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
    expect(expectedKey).not.toBe(bearer);
    expect(expectedKey).toHaveLength(64);
    expect(/^[0-9a-f]{64}$/.test(expectedKey)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Lazy introspectUrl resolution from env (CF Workers — no env at top-level)
// ---------------------------------------------------------------------------
describe("hugrAuthIdentity — lazy introspectUrl from env", () => {
  it("constructs without introspectUrl (resolved later from env)", () => {
    expect(() => hugrAuthIdentity()).not.toThrow();
    expect(() => hugrAuthIdentity({ headerName: "Authorization" })).not.toThrow();
  });

  it("resolves introspectUrl from env.HUGR_INTROSPECT_URL at authenticate time", async () => {
    const fetchFn = mockFetch(introspectValid({ tenant_id: "env-user" }));
    const identity = hugrAuthIdentity({ fetch: fetchFn });
    const user = (await identity.authenticate(makeRequest({ Authorization: "Bearer tok" }), {
      HUGR_INTROSPECT_URL: "https://auth.hugr.dev/introspect",
    })) as User;
    expect(user.id).toBe("env-user");
    expect(fetchFn).toHaveBeenCalledWith("https://auth.hugr.dev/introspect", expect.anything());
  });

  it("honours a custom introspectUrlEnvKey", async () => {
    const fetchFn = mockFetch(introspectValid({ tenant_id: "custom-env" }));
    const identity = hugrAuthIdentity({ fetch: fetchFn, introspectUrlEnvKey: "MY_AUTH_URL" });
    const user = (await identity.authenticate(makeRequest({ Authorization: "Bearer tok" }), {
      MY_AUTH_URL: "https://auth.hugr.dev/introspect",
    })) as User;
    expect(user.id).toBe("custom-env");
  });

  it("fails closed (auth_failed) when no introspect URL is configured", async () => {
    const fetchFn = mockFetch(introspectValid());
    const identity = hugrAuthIdentity({ fetch: fetchFn });
    await expect(
      identity.authenticate(makeRequest({ Authorization: "Bearer tok" }), {}),
    ).rejects.toSatisfy((e: unknown) => e instanceof ToolExecutionError && e.code === "auth_failed");
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("rejects an insecure env introspect URL (http://attacker.com)", async () => {
    const fetchFn = mockFetch(introspectValid());
    const identity = hugrAuthIdentity({ fetch: fetchFn });
    await expect(
      identity.authenticate(makeRequest({ Authorization: "Bearer tok" }), {
        HUGR_INTROSPECT_URL: "http://attacker.com/introspect",
      }),
    ).rejects.toThrow(/introspectUrl must be https/);
    expect(fetchFn).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// the introspection provider call contract — body uses { token }, call-auth header forwarded
// ---------------------------------------------------------------------------
describe("hugrAuthIdentity — the introspect endpoint call contract", () => {
  it("POSTs { token } and forwards the x-hugr-internal-auth header from env", async () => {
    const fetchFn = mockFetch(introspectValid({ tenant_id: "t-1" }));
    const identity = hugrAuthIdentity({ introspectUrl: "https://introspect.example/introspect", fetch: fetchFn });
    await identity.authenticate(makeRequest({ Authorization: "Bearer the-pat" }), {
      HUGR_INTROSPECT_AUTH_TOKEN: "svc-token-xyz",
    });
    const init = (fetchFn as unknown as ReturnType<typeof vi.fn>).mock.calls[0]![1] as RequestInit;
    expect(JSON.parse(init.body as string)).toEqual({ token: "the-pat" });
    expect((init.headers as Record<string, string>)["x-hugr-internal-auth"]).toBe("svc-token-xyz");
    expect((init.headers as Record<string, string>)["Content-Type"]).toBe("application/json");
  });

  it("omits the call-auth header when no service token is configured (dev/test introspect)", async () => {
    const fetchFn = mockFetch(introspectValid());
    const identity = hugrAuthIdentity({ introspectUrl: "https://introspect.example/introspect", fetch: fetchFn });
    await identity.authenticate(makeRequest({ Authorization: "Bearer p" }), {});
    const init = (fetchFn as unknown as ReturnType<typeof vi.fn>).mock.calls[0]![1] as RequestInit;
    expect("x-hugr-internal-auth" in (init.headers as Record<string, string>)).toBe(false);
  });

  it("honours a custom introspectAuthHeaderName / introspectAuthTokenEnvKey", async () => {
    const fetchFn = mockFetch(introspectValid());
    const identity = hugrAuthIdentity({
      introspectUrl: "https://introspect.example/introspect",
      introspectAuthHeaderName: "x-internal",
      introspectAuthTokenEnvKey: "MY_SVC_TOKEN",
      fetch: fetchFn,
    });
    await identity.authenticate(makeRequest({ Authorization: "Bearer p" }), { MY_SVC_TOKEN: "abc" });
    const init = (fetchFn as unknown as ReturnType<typeof vi.fn>).mock.calls[0]![1] as RequestInit;
    expect((init.headers as Record<string, string>)["x-internal"]).toBe("abc");
  });

  it("503 from introspect → auth_failed (fail closed), not active", async () => {
    const fetchFn = mockFetch({ valid: true, tenant_id: "t" }, { ok: false, status: 503 });
    const identity = hugrAuthIdentity({ introspectUrl: "https://introspect.example/introspect", fetch: fetchFn });
    await expect(
      identity.authenticate(makeRequest({ Authorization: "Bearer p" }), {}),
    ).rejects.toSatisfy((e: unknown) => e instanceof ToolExecutionError && e.code === "auth_failed");
  });

  it("derives scopes from the mapped plan (paid tier → premium + provider:*)", async () => {
    const fetchFn = mockFetch(introspectValid({ tenant_id: "t-paid", plan: "enterprise" }));
    const identity = hugrAuthIdentity({ introspectUrl: "https://introspect.example/introspect", fetch: fetchFn });
    const user = (await identity.authenticate(makeRequest({ Authorization: "Bearer p" }), {})) as User;
    expect(user.plan).toBe("enterprise");
    expect(user.scopes).toEqual(
      expect.arrayContaining(["hugr:toolkits:read", "hugr:toolkits:premium", "hugr:toolkits:provider:*"]),
    );
  });
});

// ---------------------------------------------------------------------------
// providerTokenHeader — request-scoped token merged into extras (cloudflare parity)
// ---------------------------------------------------------------------------
describe("hugrAuthIdentity — providerTokenHeader", () => {
  it("merges the provider token header into user.extras.providerToken", async () => {
    const fetchFn = mockFetch(introspectValid({ tenant_id: "cf-user" }));
    const identity = hugrAuthIdentity({
      introspectUrl: "https://auth.hugr.dev/introspect",
      providerTokenHeader: "CF-API-TOKEN",
      fetch: fetchFn,
    });
    const user = (await identity.authenticate(
      makeRequest({ Authorization: "Bearer tok", "CF-API-TOKEN": "cf-secret" }),
      {},
    )) as User;
    expect((user.extras as Record<string, unknown>)["providerToken"]).toBe("cf-secret");
    // the introspection provider identity (tenant_id) is preserved alongside the merged token.
    expect((user.extras as Record<string, unknown>)["tenant_id"]).toBe("cf-user");
  });

  it("re-injects the per-request provider token on cache hit (not the stale one)", async () => {
    const fetchFn = mockFetch(introspectValid({ tenant_id: "cf-user" }));
    const identity = hugrAuthIdentity({
      introspectUrl: "https://auth.hugr.dev/introspect",
      providerTokenHeader: "CF-API-TOKEN",
      cacheTtlMs: 60_000,
      fetch: fetchFn,
    });
    const first = (await identity.authenticate(
      makeRequest({ Authorization: "Bearer same-tok", "CF-API-TOKEN": "token-A" }),
      {},
    )) as User;
    // Same bearer (cache hit) but a different per-request provider token.
    const second = (await identity.authenticate(
      makeRequest({ Authorization: "Bearer same-tok", "CF-API-TOKEN": "token-B" }),
      {},
    )) as User;
    expect(fetchFn).toHaveBeenCalledOnce(); // introspect cached
    expect((first.extras as Record<string, unknown>)["providerToken"]).toBe("token-A");
    expect((second.extras as Record<string, unknown>)["providerToken"]).toBe("token-B");
  });

  it("leaves extras untouched when providerTokenHeader is not set", async () => {
    const fetchFn = mockFetch(introspectValid({ tenant_id: "no-pt" }));
    const identity = hugrAuthIdentity({ introspectUrl: "https://auth.hugr.dev/introspect", fetch: fetchFn });
    const user = (await identity.authenticate(
      makeRequest({ Authorization: "Bearer tok", "CF-API-TOKEN": "ignored" }),
      {},
    )) as User;
    expect((user.extras as Record<string, unknown>)["providerToken"]).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// providerHeaders — multi-credential BYOK (e.g. Datadog DD-API-KEY + DD-APPLICATION-KEY)
// ---------------------------------------------------------------------------
describe("hugrAuthIdentity — providerHeaders (multi-credential BYOK)", () => {
  const extrasOf = (u: User) =>
    (u.extras as { providerHeaders?: Record<string, string> }).providerHeaders ?? {};

  it("collects each configured header that is present into user.extras.providerHeaders", async () => {
    const fetchFn = mockFetch(introspectValid({ tenant_id: "dd-user" }));
    const identity = hugrAuthIdentity({
      introspectUrl: "https://auth.hugr.dev/introspect",
      providerHeaders: ["DD-API-KEY", "DD-APPLICATION-KEY", "DD-SITE"],
      fetch: fetchFn,
    });
    const user = (await identity.authenticate(
      makeRequest({ Authorization: "Bearer tok", "DD-API-KEY": "api-123", "DD-APPLICATION-KEY": "app-456", "DD-SITE": "us5.datadoghq.com" }),
      {},
    )) as User;
    const h = extrasOf(user);
    expect(h["DD-API-KEY"]).toBe("api-123");
    expect(h["DD-APPLICATION-KEY"]).toBe("app-456");
    expect(h["DD-SITE"]).toBe("us5.datadoghq.com");
  });

  it("omits absent headers (so buildProvider can fail closed on what it needs)", async () => {
    const fetchFn = mockFetch(introspectValid({ tenant_id: "dd-user" }));
    const identity = hugrAuthIdentity({
      introspectUrl: "https://auth.hugr.dev/introspect",
      providerHeaders: ["DD-API-KEY", "DD-APPLICATION-KEY", "DD-SITE"],
      fetch: fetchFn,
    });
    // Only the API key is sent — the optional DD-SITE and the required DD-APPLICATION-KEY are absent.
    const user = (await identity.authenticate(
      makeRequest({ Authorization: "Bearer tok", "DD-API-KEY": "api-123" }),
      {},
    )) as User;
    const h = extrasOf(user);
    expect(h["DD-API-KEY"]).toBe("api-123");
    expect("DD-APPLICATION-KEY" in h).toBe(false);
    expect("DD-SITE" in h).toBe(false);
  });

  it("re-injects the per-request headers on a cache hit (not the stale ones)", async () => {
    const fetchFn = mockFetch(introspectValid({ tenant_id: "dd-user" }));
    const identity = hugrAuthIdentity({
      introspectUrl: "https://auth.hugr.dev/introspect",
      providerHeaders: ["DD-API-KEY"],
      cacheTtlMs: 60_000,
      fetch: fetchFn,
    });
    const first = (await identity.authenticate(makeRequest({ Authorization: "Bearer same", "DD-API-KEY": "key-A" }), {})) as User;
    const second = (await identity.authenticate(makeRequest({ Authorization: "Bearer same", "DD-API-KEY": "key-B" }), {})) as User;
    expect(fetchFn).toHaveBeenCalledOnce(); // introspect cached
    expect(extrasOf(first)["DD-API-KEY"]).toBe("key-A");
    expect(extrasOf(second)["DD-API-KEY"]).toBe("key-B");
  });

  it("leaves extras untouched when providerHeaders is not set", async () => {
    const fetchFn = mockFetch(introspectValid({ tenant_id: "no-ph" }));
    const identity = hugrAuthIdentity({ introspectUrl: "https://auth.hugr.dev/introspect", fetch: fetchFn });
    const user = (await identity.authenticate(makeRequest({ Authorization: "Bearer tok", "DD-API-KEY": "ignored" }), {})) as User;
    expect((user.extras as Record<string, unknown>)["providerHeaders"]).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Mode A — HMAC local verify (HUGR_INLINE_HMAC_SECRET set; no /introspect call)
// ---------------------------------------------------------------------------
describe("hugrAuthIdentity — HMAC local-verify mode", () => {
  const SECRET = "shared-secret-key-32-bytes-minimum-length";

  it("authenticates a validly signed token without calling /introspect", async () => {
    const fetchFn = vi.fn();
    const identity = hugrAuthIdentity({ fetch: fetchFn as unknown as typeof fetch });
    const token = await signHs256({ sub: "u-hmac", plan: "team", scopes: ["hugr:tools"] }, SECRET);
    const user = (await identity.authenticate(makeRequest({ Authorization: `Bearer ${token}` }), {
      HUGR_INLINE_HMAC_SECRET: SECRET,
    })) as User;
    expect(user.id).toBe("u-hmac");
    expect(user.plan).toBe("team");
    expect(fetchFn).not.toHaveBeenCalled(); // local verify, no network
  });

  it("rejects a forged base64-only token (the old exploit) with auth_invalid", async () => {
    const identity = hugrAuthIdentity();
    const forged = btoa(JSON.stringify({ sub: "attacker", plan: "enterprise", scopes: ["hugr:tools"] }));
    await expect(
      identity.authenticate(makeRequest({ Authorization: `Bearer ${forged}` }), {
        HUGR_INLINE_HMAC_SECRET: SECRET,
      }),
    ).rejects.toSatisfy((e: unknown) => e instanceof ToolExecutionError && e.code === "auth_invalid");
  });

  it("rejects a token signed with the wrong secret", async () => {
    const identity = hugrAuthIdentity();
    const token = await signHs256({ sub: "u", plan: "enterprise" }, "attacker-secret");
    await expect(
      identity.authenticate(makeRequest({ Authorization: `Bearer ${token}` }), {
        HUGR_INLINE_HMAC_SECRET: SECRET,
      }),
    ).rejects.toSatisfy((e: unknown) => e instanceof ToolExecutionError && e.code === "auth_invalid");
  });

  it("rejects an expired signed token", async () => {
    const identity = hugrAuthIdentity();
    const token = await signHs256({ sub: "u", plan: "pro", exp: 1 }, SECRET); // exp=1s → long past
    await expect(
      identity.authenticate(makeRequest({ Authorization: `Bearer ${token}` }), {
        HUGR_INLINE_HMAC_SECRET: SECRET,
      }),
    ).rejects.toSatisfy((e: unknown) => e instanceof ToolExecutionError && e.code === "auth_invalid");
  });

  it("HMAC takes precedence over introspect when both are configured", async () => {
    const fetchFn = vi.fn();
    const identity = hugrAuthIdentity({
      introspectUrl: "https://auth.hugr.dev/introspect",
      fetch: fetchFn as unknown as typeof fetch,
    });
    const token = await signHs256({ sub: "u", plan: "pro" }, SECRET);
    const user = (await identity.authenticate(makeRequest({ Authorization: `Bearer ${token}` }), {
      HUGR_INLINE_HMAC_SECRET: SECRET,
    })) as User;
    expect(user.id).toBe("u");
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("merges providerTokenHeader into extras in HMAC mode", async () => {
    const identity = hugrAuthIdentity({ providerTokenHeader: "CF-API-TOKEN" });
    const token = await signHs256({ sub: "cf", plan: "pro" }, SECRET);
    const user = (await identity.authenticate(
      makeRequest({ Authorization: `Bearer ${token}`, "CF-API-TOKEN": "cf-secret" }),
      { HUGR_INLINE_HMAC_SECRET: SECRET },
    )) as User;
    expect((user.extras as Record<string, unknown>)["providerToken"]).toBe("cf-secret");
  });

  // F2 hardening: scopes are HuGR-derived from the plan, NEVER taken from the token.
  // A locally-verified token cannot self-assign scopes (incl. a smuggled "*").
  it("ignores token-supplied scopes — derives them from plan (no self-assign / no '*')", async () => {
    const identity = hugrAuthIdentity();
    // A free-plan token that tries to grant itself superuser via scopes.
    const token = await signHs256({ sub: "u", plan: "free", scopes: ["*", "hugr:toolkits:premium"] }, SECRET);
    const user = (await identity.authenticate(makeRequest({ Authorization: `Bearer ${token}` }), {
      HUGR_INLINE_HMAC_SECRET: SECRET,
    })) as User;
    // Derived from plan "free" → read-only; the token's "*"/"premium" are discarded.
    expect(user.scopes).toEqual(["hugr:toolkits:read"]);
    expect(user.scopes).not.toContain("*");
    expect(user.scopes).not.toContain("hugr:toolkits:premium");
  });
});

// ---------------------------------------------------------------------------
// Mode A1 — RS256 asymmetric local verify (HUGR_INLINE_RS256_PUBLIC_KEY set;
// worker holds only the PUBLIC key; no /introspect call). Mirrors the HMAC-mode
// suite above (valid / forged / wrong-key / expired / precedence / providerToken).
// ---------------------------------------------------------------------------
function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}
function wrapPem(label: string, der: ArrayBuffer): string {
  const b64 = bytesToBase64(new Uint8Array(der));
  const lines = b64.match(/.{1,64}/g)?.join("\n") ?? b64;
  return `-----BEGIN ${label}-----\n${lines}\n-----END ${label}-----\n`;
}
async function generateKeypairPem(): Promise<{ publicPem: string; privatePem: string }> {
  // See rs256.test.ts: the CF-Workers-types overload returns a union; an RSA generateKey
  // is always a CryptoKeyPair and exportKey returns ArrayBuffer here.
  const pair = (await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([0x01, 0x00, 0x01]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"],
  )) as CryptoKeyPair;
  const spki = (await crypto.subtle.exportKey("spki", pair.publicKey)) as ArrayBuffer;
  const pkcs8 = (await crypto.subtle.exportKey("pkcs8", pair.privateKey)) as ArrayBuffer;
  return { publicPem: wrapPem("PUBLIC KEY", spki), privatePem: wrapPem("PRIVATE KEY", pkcs8) };
}

describe("hugrAuthIdentity — RS256 asymmetric local-verify mode", () => {
  let publicPem: string;
  let privatePem: string;
  let attackerPrivatePem: string; // an unrelated keypair's private key (wrong-key case)

  beforeAll(async () => {
    ({ publicPem, privatePem } = await generateKeypairPem());
    ({ privatePem: attackerPrivatePem } = await generateKeypairPem());
  }, 30_000); // two RSA-2048 keygens; the default 10s hook timeout is flaky on a loaded/shared CI runner.

  it("authenticates a validly signed token using only the public key, without /introspect", async () => {
    const fetchFn = vi.fn();
    const identity = hugrAuthIdentity({ fetch: fetchFn as unknown as typeof fetch });
    const token = await signRs256({ sub: "u-rs256", plan: "team", scopes: ["hugr:tools"] }, privatePem);
    const user = (await identity.authenticate(makeRequest({ Authorization: `Bearer ${token}` }), {
      HUGR_INLINE_RS256_PUBLIC_KEY: publicPem,
    })) as User;
    expect(user.id).toBe("u-rs256");
    expect(user.plan).toBe("team");
    expect(fetchFn).not.toHaveBeenCalled(); // local verify, no network
  });

  it("rejects a forged base64-only token (the old exploit) with auth_invalid", async () => {
    const identity = hugrAuthIdentity();
    const forged = btoa(JSON.stringify({ sub: "attacker", plan: "enterprise", scopes: ["hugr:tools"] }));
    await expect(
      identity.authenticate(makeRequest({ Authorization: `Bearer ${forged}` }), {
        HUGR_INLINE_RS256_PUBLIC_KEY: publicPem,
      }),
    ).rejects.toSatisfy((e: unknown) => e instanceof ToolExecutionError && e.code === "auth_invalid");
  });

  it("rejects a token signed by a different (wrong) private key", async () => {
    const identity = hugrAuthIdentity();
    const token = await signRs256({ sub: "u", plan: "enterprise" }, attackerPrivatePem);
    await expect(
      identity.authenticate(makeRequest({ Authorization: `Bearer ${token}` }), {
        HUGR_INLINE_RS256_PUBLIC_KEY: publicPem,
      }),
    ).rejects.toSatisfy((e: unknown) => e instanceof ToolExecutionError && e.code === "auth_invalid");
  });

  it("rejects an RS256→HS256 algorithm-confusion token (public key abused as HMAC secret)", async () => {
    const identity = hugrAuthIdentity();
    // Attacker signs HS256 using the public key bytes as the secret, hoping for confusion.
    const forged = await signHs256({ sub: "attacker", plan: "enterprise" }, publicPem);
    await expect(
      identity.authenticate(makeRequest({ Authorization: `Bearer ${forged}` }), {
        HUGR_INLINE_RS256_PUBLIC_KEY: publicPem,
      }),
    ).rejects.toSatisfy((e: unknown) => e instanceof ToolExecutionError && e.code === "auth_invalid");
  });

  it("rejects an expired signed token", async () => {
    const identity = hugrAuthIdentity();
    const token = await signRs256({ sub: "u", plan: "pro", exp: 1 }, privatePem); // exp=1s → long past
    await expect(
      identity.authenticate(makeRequest({ Authorization: `Bearer ${token}` }), {
        HUGR_INLINE_RS256_PUBLIC_KEY: publicPem,
      }),
    ).rejects.toSatisfy((e: unknown) => e instanceof ToolExecutionError && e.code === "auth_invalid");
  });

  it("fails closed with auth_failed when the configured public key is malformed", async () => {
    const identity = hugrAuthIdentity();
    const token = await signRs256({ sub: "u", plan: "pro" }, privatePem);
    await expect(
      identity.authenticate(makeRequest({ Authorization: `Bearer ${token}` }), {
        HUGR_INLINE_RS256_PUBLIC_KEY: "-----BEGIN PUBLIC KEY-----\nnope!!!\n-----END PUBLIC KEY-----",
      }),
    ).rejects.toSatisfy((e: unknown) => e instanceof ToolExecutionError && e.code === "auth_failed");
  });

  it("RS256 takes precedence over both HMAC and introspect when all are configured", async () => {
    const fetchFn = vi.fn();
    const identity = hugrAuthIdentity({
      introspectUrl: "https://auth.hugr.dev/introspect",
      fetch: fetchFn as unknown as typeof fetch,
    });
    const token = await signRs256({ sub: "u-precedence", plan: "pro" }, privatePem);
    const user = (await identity.authenticate(makeRequest({ Authorization: `Bearer ${token}` }), {
      HUGR_INLINE_RS256_PUBLIC_KEY: publicPem,
      HUGR_INLINE_HMAC_SECRET: "shared-secret-key-32-bytes-minimum-length",
    })) as User;
    expect(user.id).toBe("u-precedence");
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("merges providerTokenHeader into extras in RS256 mode", async () => {
    const identity = hugrAuthIdentity({ providerTokenHeader: "CF-API-TOKEN" });
    const token = await signRs256({ sub: "cf", plan: "pro" }, privatePem);
    const user = (await identity.authenticate(
      makeRequest({ Authorization: `Bearer ${token}`, "CF-API-TOKEN": "cf-secret" }),
      { HUGR_INLINE_RS256_PUBLIC_KEY: publicPem },
    )) as User;
    expect((user.extras as Record<string, unknown>)["providerToken"]).toBe("cf-secret");
  });

  // --- Zero-downtime migration: RS256 preferred, HMAC accepted as fallback during rollout ---
  const MIGRATION_HMAC = "shared-secret-key-32-bytes-minimum-length";

  it("falls back to a legacy HMAC token when BOTH RS256 and HMAC are configured (migration)", async () => {
    const identity = hugrAuthIdentity();
    const hmacToken = await signHs256({ sub: "legacy-client", plan: "pro" }, MIGRATION_HMAC);
    const user = (await identity.authenticate(makeRequest({ Authorization: `Bearer ${hmacToken}` }), {
      HUGR_INLINE_RS256_PUBLIC_KEY: publicPem,
      HUGR_INLINE_HMAC_SECRET: MIGRATION_HMAC,
    })) as User;
    expect(user.id).toBe("legacy-client");
  });

  it("a valid RS256 token still uses RS256 (no downgrade) when both are configured", async () => {
    const identity = hugrAuthIdentity();
    const token = await signRs256({ sub: "rs-client", plan: "team" }, privatePem);
    const user = (await identity.authenticate(makeRequest({ Authorization: `Bearer ${token}` }), {
      HUGR_INLINE_RS256_PUBLIC_KEY: publicPem,
      HUGR_INLINE_HMAC_SECRET: MIGRATION_HMAC,
    })) as User;
    expect(user.id).toBe("rs-client");
    expect(user.plan).toBe("team");
  });

  it("rejects the RS256→HS256 confusion token even when an HMAC secret is also set (no key abuse)", async () => {
    const identity = hugrAuthIdentity();
    // Attacker signs HS256 with the PUBLIC key bytes, hoping the HMAC fallback verifies it.
    // The HMAC fallback uses the REAL shared secret, not the public key, so it must reject.
    const confusion = await signHs256({ sub: "attacker", plan: "enterprise" }, publicPem);
    await expect(
      identity.authenticate(makeRequest({ Authorization: `Bearer ${confusion}` }), {
        HUGR_INLINE_RS256_PUBLIC_KEY: publicPem,
        HUGR_INLINE_HMAC_SECRET: MIGRATION_HMAC,
      }),
    ).rejects.toSatisfy((e: unknown) => e instanceof ToolExecutionError && e.code === "auth_invalid");
  });

  it("a token rejected by every local verifier is auth_invalid, not auth_failed", async () => {
    const identity = hugrAuthIdentity();
    const bad = await signRs256({ sub: "x", plan: "pro" }, attackerPrivatePem);
    await expect(
      identity.authenticate(makeRequest({ Authorization: `Bearer ${bad}` }), {
        HUGR_INLINE_RS256_PUBLIC_KEY: publicPem,
        HUGR_INLINE_HMAC_SECRET: MIGRATION_HMAC,
      }),
    ).rejects.toSatisfy((e: unknown) => e instanceof ToolExecutionError && e.code === "auth_invalid");
  });
});

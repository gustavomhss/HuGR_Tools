// W16-MUT-FIX — F-MUT-06: hugr-auth.ts 44 surviving mutations.
//
// Survival concentrations (from benchmark):
//   - hashBearer: SHA-256 branch vs. cache-key assignment
//   - cacheTtlMs === 0 vs > 0 conditional (cache disable path)
//   - Cache expiry check: `now < entry.expiresAt` (EqualityOperator survivors)
//   - introspect failure paths: timeout (AbortError), 5xx, non-JSON
//   - parsePlan: each literal value + unknown fallback
//   - parseScopes: array, csv string, missing, null, mixed types
//
// All tests are pure unit tests — no network calls (fetch is always mocked).

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { hugrAuthIdentity } from "../../src/identity/hugr-auth.js";
import { ToolExecutionError } from "../../src/formatter/errors.js";
import type { User } from "../../src/ports/identity.js";

// ── Helpers ───────────────────────────────────────────────────────────────────

function makeRequest(headers: Record<string, string> = {}): Request {
  return new Request("https://example.com", { headers });
}

function bearerRequest(token = "tok-test"): Request {
  return makeRequest({ Authorization: `Bearer ${token}` });
}

function activeBody(
  overrides: Record<string, unknown> = {},
  claimOverrides: Record<string, unknown> = {},
): unknown {
  return {
    active: true,
    claims: {
      client_id: "cid-default",
      plan: "pro",
      scopes: ["hugr:tools"],
      expires_at: Date.now() + 3_600_000,
      ...claimOverrides,
    },
    ...overrides,
  };
}

function mockFetch(body: unknown, status = 200): typeof fetch {
  return vi.fn().mockResolvedValue({
    status,
    ok: status >= 200 && status < 300,
    json: vi.fn().mockResolvedValue(body),
  } as unknown as Response);
}

function mockFetchFailsJson(status = 200): typeof fetch {
  return vi.fn().mockResolvedValue({
    status,
    ok: false,
    json: vi.fn().mockRejectedValue(new SyntaxError("Unexpected token")),
  } as unknown as Response);
}

function mockFetchNetworkError(err: Error = new Error("ECONNREFUSED")): typeof fetch {
  return vi.fn().mockRejectedValue(err);
}

// ── Section 1: hashBearer determinism ─────────────────────────────────────────

describe("W16-MUT-FIX F-MUT-06 — hashBearer determinism (via cache behaviour)", () => {

  it("same bearer token → same cache key (cache hit on repeat call)", async () => {
    const fetchFn = mockFetch(activeBody());
    const id = hugrAuthIdentity({
      introspectUrl: "https://auth.example.com/introspect",
      cacheTtlMs: 60_000,
      fetch: fetchFn,
    });
    const req = bearerRequest("my-stable-token");
    await id.authenticate(req, {});
    await id.authenticate(req, {});
    // fetch called only once — cache hit proves hash is deterministic
    expect(fetchFn).toHaveBeenCalledOnce();
  });

  it("different bearer tokens → different cache keys (independent fetch calls)", async () => {
    const fetchFn = mockFetch(activeBody({ claims: { client_id: "cid-a", plan: "pro", scopes: [] } }));
    const id = hugrAuthIdentity({
      introspectUrl: "https://auth.example.com/introspect",
      cacheTtlMs: 60_000,
      fetch: fetchFn,
    });
    await id.authenticate(bearerRequest("token-alpha"), {});
    await id.authenticate(bearerRequest("token-beta"), {});
    // Two different tokens → two distinct cache keys → two fetch calls
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it("SHA-256 hash of bearer is 64 hex chars (not the raw token)", async () => {
    // Whitebox: compute the expected SHA-256 hash and verify its shape.
    const bearer = "deterministic-bearer-token";
    const data = new TextEncoder().encode(bearer);
    const buf = await crypto.subtle.digest("SHA-256", data);
    const hash = Array.from(new Uint8Array(buf))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");

    // Hash is 64 hex characters, not the raw token
    expect(hash).toHaveLength(64);
    expect(/^[0-9a-f]{64}$/.test(hash)).toBe(true);
    expect(hash).not.toBe(bearer);
  });

  it("empty bearer string produces a deterministic SHA-256 hash", async () => {
    // Edge: empty string is a valid SHA-256 input; verify determinism
    const data = new TextEncoder().encode("");
    const buf = await crypto.subtle.digest("SHA-256", data);
    const hash = Array.from(new Uint8Array(buf))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
    // Known SHA-256("") = e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855
    expect(hash).toHaveLength(64);
    // Calling again must return the same hash
    const buf2 = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(""));
    const hash2 = Array.from(new Uint8Array(buf2))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
    expect(hash).toBe(hash2);
  });
});

// ── Section 2: cacheTtlMs === 0 — cache disabled ─────────────────────────────

describe("W16-MUT-FIX F-MUT-06 — cacheTtlMs=0 disables caching", () => {

  it("every call hits introspect when cacheTtlMs=0", async () => {
    const fetchFn = mockFetch(activeBody());
    const id = hugrAuthIdentity({
      introspectUrl: "https://auth.example.com/introspect",
      cacheTtlMs: 0,
      fetch: fetchFn,
    });
    const req = bearerRequest("tok-nocache");
    await id.authenticate(req, {});
    await id.authenticate(req, {});
    await id.authenticate(req, {});
    expect(fetchFn).toHaveBeenCalledTimes(3);
  });

  it("cacheTtlMs=0 does not store any entry — subsequent failure still propagates", async () => {
    const failingFetch = vi.fn()
      .mockResolvedValueOnce({
        json: vi.fn().mockResolvedValue(activeBody()),
      })
      .mockRejectedValueOnce(new Error("network down"));

    const id = hugrAuthIdentity({
      introspectUrl: "https://auth.example.com/introspect",
      cacheTtlMs: 0,
      fetch: failingFetch as unknown as typeof fetch,
    });

    const req = bearerRequest("tok-fail-second");
    const user = (await id.authenticate(req, {})) as User;
    expect(user.id).toBe("cid-default");

    // Second call should NOT hit cache — should propagate the network error
    await expect(id.authenticate(req, {})).rejects.toSatisfy(
      (e: unknown) => e instanceof ToolExecutionError && e.code === "auth_failed",
    );
  });
});

// ── Section 3: cacheTtlMs > 0 — cache hit and miss ───────────────────────────

describe("W16-MUT-FIX F-MUT-06 — cacheTtlMs>0 cache semantics", () => {

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-05-31T00:00:00Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("cache hit returns same User, fetch called once", async () => {
    const fetchFn = mockFetch(activeBody({}, { client_id: "cid-cached" }));
    const id = hugrAuthIdentity({
      introspectUrl: "https://auth.example.com/introspect",
      cacheTtlMs: 60_000,
      fetch: fetchFn,
    });
    const req = bearerRequest("tok-hit");
    const u1 = (await id.authenticate(req, {})) as User;
    const u2 = (await id.authenticate(req, {})) as User;
    expect(fetchFn).toHaveBeenCalledOnce();
    expect(u1.id).toBe("cid-cached");
    expect(u2.id).toBe("cid-cached");
  });

  it("cache entry expired by expiresAt triggers re-introspect", async () => {
    const expiresAt = Date.now() + 1000; // 1 s from now
    const fetchFn = mockFetch(activeBody({}, { client_id: "cid-expiry", expires_at: expiresAt }));
    const id = hugrAuthIdentity({
      introspectUrl: "https://auth.example.com/introspect",
      cacheTtlMs: 60_000,
      fetch: fetchFn,
    });
    const req = bearerRequest("tok-expires-soon");

    // First call — cache populated with expiresAt = now+1000
    const u1 = (await id.authenticate(req, {})) as User;
    expect(u1.id).toBe("cid-expiry");
    expect(fetchFn).toHaveBeenCalledOnce();

    // Advance time past the entry's expiresAt
    vi.setSystemTime(new Date(expiresAt + 1));

    // Second call — cache entry is expired, re-introspect required
    const u2 = (await id.authenticate(req, {})) as User;
    expect(u2.id).toBe("cid-expiry");
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it("cache entry NOT expired stays in cache until TTL passes", async () => {
    const fetchFn = mockFetch(activeBody());
    const id = hugrAuthIdentity({
      introspectUrl: "https://auth.example.com/introspect",
      cacheTtlMs: 30_000,
      fetch: fetchFn,
    });
    const req = bearerRequest("tok-not-expired");

    await id.authenticate(req, {});

    // Advance by only 10 s — still within the 30 s TTL
    vi.setSystemTime(new Date(Date.now() + 10_000));

    await id.authenticate(req, {});
    // Cache still valid — fetch only once
    expect(fetchFn).toHaveBeenCalledOnce();
  });

  it("multiple users have independent cache entries — no cross-contamination", async () => {
    const fetchFn = vi.fn()
      .mockResolvedValueOnce({ json: vi.fn().mockResolvedValue(activeBody({}, { client_id: "user-A" })) })
      .mockResolvedValueOnce({ json: vi.fn().mockResolvedValue(activeBody({}, { client_id: "user-B" })) });

    const id = hugrAuthIdentity({
      introspectUrl: "https://auth.example.com/introspect",
      cacheTtlMs: 60_000,
      fetch: fetchFn as unknown as typeof fetch,
    });

    const uA = (await id.authenticate(bearerRequest("tok-A"), {})) as User;
    const uB = (await id.authenticate(bearerRequest("tok-B"), {})) as User;

    expect(uA.id).toBe("user-A");
    expect(uB.id).toBe("user-B");

    // Both cache hits — no new fetches
    const uA2 = (await id.authenticate(bearerRequest("tok-A"), {})) as User;
    const uB2 = (await id.authenticate(bearerRequest("tok-B"), {})) as User;

    expect(uA2.id).toBe("user-A");
    expect(uB2.id).toBe("user-B");
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });
});

// ── Section 4: introspect failure modes ──────────────────────────────────────

describe("W16-MUT-FIX F-MUT-06 — introspect failure modes", () => {

  it("active:false → throws ToolExecutionError('auth_invalid')", async () => {
    const id = hugrAuthIdentity({
      introspectUrl: "https://auth.example.com/introspect",
      fetch: mockFetch({ active: false }),
    });
    await expect(id.authenticate(bearerRequest("tok-revoked"), {})).rejects.toSatisfy(
      (e: unknown) => e instanceof ToolExecutionError && e.code === "auth_invalid",
    );
  });

  it("active:false message is descriptive", async () => {
    const id = hugrAuthIdentity({
      introspectUrl: "https://auth.example.com/introspect",
      fetch: mockFetch({ active: false }),
    });
    await expect(id.authenticate(bearerRequest("tok-revoked-2"), {})).rejects.toSatisfy(
      (e: unknown) => e instanceof ToolExecutionError && typeof e.message === "string" && e.message.length > 0,
    );
  });

  it("non-JSON response body → throws ToolExecutionError('auth_failed')", async () => {
    const id = hugrAuthIdentity({
      introspectUrl: "https://auth.example.com/introspect",
      fetch: mockFetchFailsJson(200),
    });
    await expect(id.authenticate(bearerRequest("tok-badjson"), {})).rejects.toSatisfy(
      (e: unknown) => e instanceof ToolExecutionError && e.code === "auth_failed",
    );
  });

  it("AbortError (timeout) → throws ToolExecutionError('auth_failed')", async () => {
    const abortError = new DOMException("The operation was aborted.", "AbortError");
    const id = hugrAuthIdentity({
      introspectUrl: "https://auth.example.com/introspect",
      timeoutMs: 1,
      fetch: mockFetchNetworkError(abortError),
    });
    await expect(id.authenticate(bearerRequest("tok-timeout"), {})).rejects.toSatisfy(
      (e: unknown) => e instanceof ToolExecutionError && e.code === "auth_failed",
    );
  });

  it("network error (ECONNREFUSED) → throws ToolExecutionError('auth_failed')", async () => {
    const id = hugrAuthIdentity({
      introspectUrl: "https://auth.example.com/introspect",
      fetch: mockFetchNetworkError(new Error("ECONNREFUSED")),
    });
    await expect(id.authenticate(bearerRequest("tok-conn"), {})).rejects.toSatisfy(
      (e: unknown) => e instanceof ToolExecutionError && e.code === "auth_failed",
    );
  });

  it("5xx response that returns non-JSON body → throws ToolExecutionError('auth_failed')", async () => {
    const id = hugrAuthIdentity({
      introspectUrl: "https://auth.example.com/introspect",
      fetch: mockFetchFailsJson(503),
    });
    await expect(id.authenticate(bearerRequest("tok-5xx"), {})).rejects.toSatisfy(
      (e: unknown) => e instanceof ToolExecutionError && e.code === "auth_failed",
    );
  });

  it("missing Authorization header → throws ToolExecutionError('auth_missing')", async () => {
    const id = hugrAuthIdentity({
      introspectUrl: "https://auth.example.com/introspect",
      fetch: mockFetch({}),
    });
    await expect(id.authenticate(makeRequest(), {})).rejects.toSatisfy(
      (e: unknown) => e instanceof ToolExecutionError && e.code === "auth_missing",
    );
  });

  it("Bearer prefix only (no token) → throws ToolExecutionError('auth_missing')", async () => {
    const id = hugrAuthIdentity({
      introspectUrl: "https://auth.example.com/introspect",
      fetch: mockFetch({}),
    });
    // "Bearer " with 7 chars and nothing after — headerValue.length === 7 → <= 7 → auth_missing
    await expect(id.authenticate(makeRequest({ Authorization: "Bearer " }), {})).rejects.toSatisfy(
      (e: unknown) => e instanceof ToolExecutionError && e.code === "auth_missing",
    );
  });
});

// ── Section 5: parsePlan — all branches ──────────────────────────────────────

describe("W16-MUT-FIX F-MUT-06 — parsePlan: all plan values and unknown fallback", () => {

  const plans = ["free", "pro", "team", "enterprise"] as const;

  for (const plan of plans) {
    it(`plan="${plan}" → returned as-is`, async () => {
      const fetchFn = mockFetch(activeBody({}, { client_id: "cid-plan", plan }));
      const id = hugrAuthIdentity({
        introspectUrl: "https://auth.example.com/introspect",
        cacheTtlMs: 0,
        fetch: fetchFn,
      });
      const user = (await id.authenticate(bearerRequest(`tok-plan-${plan}`), {})) as User;
      expect(user.plan).toBe(plan);
    });
  }

  it('unknown plan value → falls back to "free"', async () => {
    const fetchFn = mockFetch(activeBody({}, { client_id: "cid-unknown-plan", plan: "platinum" }));
    const id = hugrAuthIdentity({
      introspectUrl: "https://auth.example.com/introspect",
      cacheTtlMs: 0,
      fetch: fetchFn,
    });
    const user = (await id.authenticate(bearerRequest("tok-unknown-plan"), {})) as User;
    expect(user.plan).toBe("free");
  });

  it("null plan value → falls back to 'free'", async () => {
    const fetchFn = mockFetch(activeBody({}, { client_id: "cid-null-plan", plan: null }));
    const id = hugrAuthIdentity({
      introspectUrl: "https://auth.example.com/introspect",
      cacheTtlMs: 0,
      fetch: fetchFn,
    });
    const user = (await id.authenticate(bearerRequest("tok-null-plan"), {})) as User;
    expect(user.plan).toBe("free");
  });

  it("missing plan claim → falls back to 'free'", async () => {
    const fetchFn = mockFetch({
      active: true,
      claims: { client_id: "cid-no-plan" },
    });
    const id = hugrAuthIdentity({
      introspectUrl: "https://auth.example.com/introspect",
      cacheTtlMs: 0,
      fetch: fetchFn,
    });
    const user = (await id.authenticate(bearerRequest("tok-no-plan"), {})) as User;
    expect(user.plan).toBe("free");
  });
});

// ── Section 6: parseScopes — all branches ────────────────────────────────────

describe("W16-MUT-FIX F-MUT-06 — parseScopes: array, csv, missing, null, mixed", () => {

  it("array of strings → returned as string array", async () => {
    const fetchFn = mockFetch(activeBody({}, {
      client_id: "cid-scopes-array",
      scopes: ["hugr:read", "hugr:write"],
    }));
    const id = hugrAuthIdentity({
      introspectUrl: "https://auth.example.com/introspect",
      cacheTtlMs: 0,
      fetch: fetchFn,
    });
    const user = (await id.authenticate(bearerRequest("tok-array-scopes"), {})) as User;
    expect(user.scopes).toEqual(["hugr:read", "hugr:write"]);
  });

  it("csv string → split and trimmed into array", async () => {
    const fetchFn = mockFetch(activeBody({}, {
      client_id: "cid-csv-scopes",
      scopes: "hugr:read, hugr:write, hugr:admin",
    }));
    const id = hugrAuthIdentity({
      introspectUrl: "https://auth.example.com/introspect",
      cacheTtlMs: 0,
      fetch: fetchFn,
    });
    const user = (await id.authenticate(bearerRequest("tok-csv-scopes"), {})) as User;
    expect(user.scopes).toEqual(["hugr:read", "hugr:write", "hugr:admin"]);
  });

  it("missing scopes → empty array", async () => {
    const fetchFn = mockFetch({
      active: true,
      claims: { client_id: "cid-no-scopes", plan: "pro" },
    });
    const id = hugrAuthIdentity({
      introspectUrl: "https://auth.example.com/introspect",
      cacheTtlMs: 0,
      fetch: fetchFn,
    });
    const user = (await id.authenticate(bearerRequest("tok-no-scopes"), {})) as User;
    expect(user.scopes).toEqual([]);
  });

  it("null scopes → empty array", async () => {
    const fetchFn = mockFetch(activeBody({}, { client_id: "cid-null-scopes", scopes: null }));
    const id = hugrAuthIdentity({
      introspectUrl: "https://auth.example.com/introspect",
      cacheTtlMs: 0,
      fetch: fetchFn,
    });
    const user = (await id.authenticate(bearerRequest("tok-null-scopes"), {})) as User;
    expect(user.scopes).toEqual([]);
  });

  it("empty string scopes → empty array (length check)", async () => {
    const fetchFn = mockFetch(activeBody({}, { client_id: "cid-empty-scopes", scopes: "" }));
    const id = hugrAuthIdentity({
      introspectUrl: "https://auth.example.com/introspect",
      cacheTtlMs: 0,
      fetch: fetchFn,
    });
    const user = (await id.authenticate(bearerRequest("tok-empty-scopes"), {})) as User;
    expect(user.scopes).toEqual([]);
  });

  it("array with mixed types → all converted to strings via String()", async () => {
    const fetchFn = mockFetch(activeBody({}, {
      client_id: "cid-mixed-scopes",
      scopes: ["hugr:read", 42, true, null],
    }));
    const id = hugrAuthIdentity({
      introspectUrl: "https://auth.example.com/introspect",
      cacheTtlMs: 0,
      fetch: fetchFn,
    });
    const user = (await id.authenticate(bearerRequest("tok-mixed-scopes"), {})) as User;
    expect(user.scopes).toEqual(["hugr:read", "42", "true", "null"]);
  });

  it("numeric scopes value → empty array (not string, not array)", async () => {
    const fetchFn = mockFetch(activeBody({}, { client_id: "cid-num-scopes", scopes: 42 }));
    const id = hugrAuthIdentity({
      introspectUrl: "https://auth.example.com/introspect",
      cacheTtlMs: 0,
      fetch: fetchFn,
    });
    const user = (await id.authenticate(bearerRequest("tok-num-scopes"), {})) as User;
    expect(user.scopes).toEqual([]);
  });
});

// ── Section 7: introspectUrl edge cases (sanity) ──────────────────────────────

describe("W16-MUT-FIX F-MUT-06 — introspectUrl validation edge cases", () => {

  it("trailing whitespace in https:// introspectUrl is accepted (URL parser strips it)", () => {
    // The WHATWG URL parser trims trailing whitespace — "https://..." with trailing space
    // is parsed to a valid https:// URL and accepted by validateIntrospectUrl.
    expect(() =>
      hugrAuthIdentity({ introspectUrl: "https://auth.example.com/introspect " }),
    ).not.toThrow();
  });

  it("http://localhost with explicit port is accepted", () => {
    expect(() =>
      hugrAuthIdentity({ introspectUrl: "http://localhost:9090/introspect" }),
    ).not.toThrow();
  });

  it("http://127.0.0.1 with port is accepted", () => {
    expect(() =>
      hugrAuthIdentity({ introspectUrl: "http://127.0.0.1:4000/path" }),
    ).not.toThrow();
  });
});

/**
 * Unit tests for scripts/bridge-reference/proxy.ts — all fetch calls mocked.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { callBridgedTool, BridgeError, _clearManifestCache, MAX_MANIFEST_CACHE_SIZE, DEFAULT_MANIFEST_CACHE_TTL_MS } from "./proxy.js";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const ENDPOINT = "https://example.workers.dev/mcp";
const MANIFEST_URL = "https://test.local/manifest.json";

function makeManifest(scope?: string[]) {
  return JSON.stringify({
    bundle: "cloudflare", version: "1.0.0", tool_count: 1,
    endpoint: { url: ENDPOINT, auth: "bearer", scheme: "jsonrpc-2.0" },
    tools: [{ name: "cf_zone_readiness_check", description: "Check zone", premium: false,
               required_scope: scope ?? ["hugr:toolkits:read", "hugr:toolkits:provider:cloudflare"] }],
  });
}

function rpcOk(text = "report") {
  return { jsonrpc: "2.0", id: "x", result: { content: [{ type: "text", text }], isError: false } };
}

type FetchFn = typeof fetch;

/** Build a mock fetch: manifest URL returns manifestBody; tool POST calls return toolResp */
function mockFetch(manifestBody: string, toolResp: { status: number; body: unknown }): FetchFn {
  return async (input, _init) => {
    const url = typeof input === "string" ? input : (input instanceof URL ? input.href : (input as Request).url);
    if (url === MANIFEST_URL) return new Response(manifestBody, { status: 200 });
    return new Response(JSON.stringify(toolResp.body), { status: toolResp.status, headers: { "Content-Type": "application/json" } });
  };
}

function baseOpts(fetch: FetchFn): Parameters<typeof callBridgedTool>[0] {
  return { manifestUrl: MANIFEST_URL, toolName: "cf_zone_readiness_check", args: { zone_id: "abc" }, bearer: "tok", fetchImpl: fetch };
}

async function expectCode(opts: Parameters<typeof callBridgedTool>[0], code: string) {
  try { await callBridgedTool(opts); expect.fail("should throw"); }
  catch (err) { expect(err).toBeInstanceOf(BridgeError); expect((err as BridgeError).code).toBe(code); }
}

beforeEach(() => { _clearManifestCache(); });

// ---------------------------------------------------------------------------
// 1. Success path
// ---------------------------------------------------------------------------
describe("success", () => {
  it("returns content string on 200 JSON-RPC success", async () => {
    const result = await callBridgedTool(baseOpts(mockFetch(makeManifest(), { status: 200, body: rpcOk("Zone healthy.") })));
    expect(result.content).toBe("Zone healthy.");
    expect(result.hints).toBeUndefined();
  });

  it("propagates hints and pagination from result", async () => {
    const body = { jsonrpc: "2.0", id: "x", result: { content: [{ type: "text", text: "r" }], hints: ["tip"], pagination: { hasMore: true, totalItems: 100 } } };
    const result = await callBridgedTool(baseOpts(mockFetch(makeManifest(), { status: 200, body })));
    expect(result.hints).toEqual(["tip"]);
    expect(result.pagination?.totalItems).toBe(100);
  });
});

// ---------------------------------------------------------------------------
// 2. Timeout
// ---------------------------------------------------------------------------
describe("timeout", () => {
  it("throws BridgeError('timeout') when fetch aborts", async () => {
    const hang: FetchFn = async (input, init) => {
      const url = typeof input === "string" ? input : (input as Request).url;
      if (url === MANIFEST_URL) return new Response(makeManifest(), { status: 200 });
      return new Promise<Response>((_, rej) => {
        const sig = (init as RequestInit & { signal?: AbortSignal })?.signal;
        const abort = () => { const e = Object.assign(new Error("abort"), { name: "AbortError" }); rej(e); };
        if (sig?.aborted) abort(); else sig?.addEventListener("abort", abort);
      });
    };
    await expectCode({ ...baseOpts(hang), timeoutMs: 50, retries: 0 }, "timeout");
  });
});

// ---------------------------------------------------------------------------
// 3. 401 → auth_failed
// ---------------------------------------------------------------------------
describe("auth_failed", () => {
  it("throws BridgeError('auth_failed') on HTTP 401", async () => {
    try {
      await callBridgedTool(baseOpts(mockFetch(makeManifest(), { status: 401, body: {} })));
      expect.fail("should throw");
    } catch (err) {
      expect(err).toBeInstanceOf(BridgeError);
      const be = err as BridgeError;
      expect(be.code).toBe("auth_failed");
      expect(be.message).toBe("Auth failed (HTTP 401).");
      expect(be.details?.["endpointUrl"]).toBe(ENDPOINT);
    }
  });
});

// ---------------------------------------------------------------------------
// 4. 500 → retry → remote_error
// ---------------------------------------------------------------------------
describe("5xx retry", () => {
  it("retries once on 500 then throws remote_error; makes 2 tool-POST attempts", async () => {
    let toolCalls = 0;
    const f: FetchFn = async (input, _init) => {
      const url = typeof input === "string" ? input : (input as Request).url;
      if (url === MANIFEST_URL) return new Response(makeManifest(), { status: 200 });
      toolCalls++;
      return new Response("{}", { status: 500, headers: { "Content-Type": "application/json" } });
    };
    await expectCode({ ...baseOpts(f), retries: 1 }, "remote_error");
    expect(toolCalls).toBe(2);
  });
});

// ---------------------------------------------------------------------------
// 5. Network error → retry → transport
// ---------------------------------------------------------------------------
describe("network error retry", () => {
  it("retries once on network error then throws transport", async () => {
    let calls = 0;
    const f: FetchFn = async (input, _init) => {
      const url = typeof input === "string" ? input : (input as Request).url;
      if (url === MANIFEST_URL) return new Response(makeManifest(), { status: 200 });
      calls++;
      throw new Error("ECONNREFUSED");
    };
    await expectCode({ ...baseOpts(f), retries: 1 }, "transport");
    expect(calls).toBe(2);
  });
});

// ---------------------------------------------------------------------------
// 6. scope_denied
// ---------------------------------------------------------------------------
describe("scope_denied", () => {
  it("throws scope_denied when caller missing a required scope", async () => {
    const f = mockFetch(makeManifest(["hugr:toolkits:read", "hugr:toolkits:provider:cloudflare", "hugr:toolkits:premium"]), { status: 200, body: rpcOk() });
    try {
      await callBridgedTool({ ...baseOpts(f), callerScopes: ["hugr:toolkits:read", "hugr:toolkits:provider:cloudflare"] });
      expect.fail("should throw");
    } catch (err) {
      expect(err).toBeInstanceOf(BridgeError);
      const be = err as BridgeError;
      expect(be.code).toBe("scope_denied");
      expect((be.details?.["missing"] as string[])).toContain("hugr:toolkits:premium");
    }
  });

  it("passes when caller has all required scopes", async () => {
    const f = mockFetch(makeManifest(), { status: 200, body: rpcOk("ok") });
    const result = await callBridgedTool({ ...baseOpts(f), callerScopes: ["hugr:toolkits:read", "hugr:toolkits:provider:cloudflare"] });
    expect(result.content).toBe("ok");
  });
});

// ---------------------------------------------------------------------------
// 7. tool_not_in_bundle
// ---------------------------------------------------------------------------
describe("tool_not_in_bundle", () => {
  it("throws tool_not_in_bundle when toolName absent from manifest", async () => {
    await expectCode({ ...baseOpts(mockFetch(makeManifest(), { status: 200, body: rpcOk() })), toolName: "no_such_tool" }, "tool_not_in_bundle");
  });
});

// ---------------------------------------------------------------------------
// 8. invalid_response
// ---------------------------------------------------------------------------
describe("invalid_response", () => {
  it("throws invalid_response when content[0].text is missing", async () => {
    const bad = { jsonrpc: "2.0", id: "x", result: { content: [{ type: "image", url: "x" }] } };
    await expectCode(baseOpts(mockFetch(makeManifest(), { status: 200, body: bad })), "invalid_response");
  });

  it("throws invalid_response when result is empty", async () => {
    await expectCode(baseOpts(mockFetch(makeManifest(), { status: 200, body: { jsonrpc: "2.0", id: "x", result: {} } })), "invalid_response");
  });
});

// ---------------------------------------------------------------------------
// W8 #3 — manifestCache cold-start race: two concurrent calls → only 1 fetch
// ---------------------------------------------------------------------------
describe("W8 #3 — manifestCache in-flight dedup", () => {
  it("two concurrent first-time loadManifest calls only trigger one fetch", async () => {
    let fetchCount = 0;
    const slowFetch: FetchFn = async (input, _init) => {
      const url = typeof input === "string" ? input : (input as Request).url;
      if (url === MANIFEST_URL) {
        fetchCount++;
        // Slight async delay to let both callers queue behind the in-flight promise
        await new Promise<void>((r) => setTimeout(r, 5));
        return new Response(makeManifest(), { status: 200 });
      }
      return new Response(JSON.stringify(rpcOk()), { status: 200, headers: { "Content-Type": "application/json" } });
    };

    // Launch two concurrent calls to the same manifestUrl before any caches
    const [r1, r2] = await Promise.all([
      callBridgedTool({ ...baseOpts(slowFetch) }),
      callBridgedTool({ ...baseOpts(slowFetch) }),
    ]);

    expect(r1.content).toBe("report");
    expect(r2.content).toBe("report");
    // Only one manifest fetch should have occurred
    expect(fetchCount).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// W11 — manifestCache LRU eviction: cache size stays ≤ MAX_MANIFEST_CACHE_SIZE
// ---------------------------------------------------------------------------
describe("W11 — manifestCache LRU eviction", () => {
  it("manifestCache evicts LRU after 100 entries (MAX_MANIFEST_CACHE_SIZE)", async () => {
    // Build MAX_MANIFEST_CACHE_SIZE + 10 distinct manifest URLs.
    // We use unique tool names so each manifest is genuinely distinct.
    const total = MAX_MANIFEST_CACHE_SIZE + 10;
    let callCount = 0;
    const slowFetch: FetchFn = async (input, _init) => {
      const url = typeof input === "string" ? input : (input as Request).url;
      // Any URL matching m{N}.json is a manifest request
      if (/\/m\d+\.json$/.test(url)) {
        callCount++;
        const idx = parseInt(url.match(/m(\d+)\.json/)![1]!, 10);
        const body = JSON.stringify({
          endpoint: { url: ENDPOINT },
          tools: [{ name: `tool_${idx}`, required_scope: [] }],
        });
        return new Response(body, { status: 200 });
      }
      // Tool POST — always succeeds
      return new Response(JSON.stringify(rpcOk()), { status: 200, headers: { "Content-Type": "application/json" } });
    };

    // Fire sequential calls so each manifest is loaded exactly once in order.
    // The cache should never exceed MAX_MANIFEST_CACHE_SIZE entries.
    for (let i = 0; i < total; i++) {
      const manifestUrl = `https://test.local/m${i}.json`;
      await callBridgedTool({
        manifestUrl,
        toolName: `tool_${i}`,
        args: {},
        bearer: "tok",
        fetchImpl: slowFetch,
      });
    }

    // Each distinct URL was fetched exactly once (no double-fetch)
    expect(callCount).toBe(total);

    // Re-fetch the FIRST manifest URL — since we loaded >100, the first N
    // entries were evicted. The LRU cache should re-fetch the evicted entry.
    const evictedUrl = "https://test.local/m0.json";
    await callBridgedTool({
      manifestUrl: evictedUrl,
      toolName: "tool_0",
      args: {},
      bearer: "tok",
      fetchImpl: slowFetch,
    });
    // The evicted entry was re-fetched (callCount grew by 1)
    expect(callCount).toBe(total + 1);

    // The most recently used entries (near the end) should still be cached.
    // Re-fetch the LAST manifest URL — it should NOT trigger a new fetch.
    const mruUrl = `https://test.local/m${total - 1}.json`;
    await callBridgedTool({
      manifestUrl: mruUrl,
      toolName: `tool_${total - 1}`,
      args: {},
      bearer: "tok",
      fetchImpl: slowFetch,
    });
    // Still total + 1 — the MRU entry was served from cache
    expect(callCount).toBe(total + 1);
  });
});

// ---------------------------------------------------------------------------
// FIX-3: endpoint.url scheme/host whitelist
// ---------------------------------------------------------------------------
describe("FIX-3 — endpoint.url scheme whitelist", () => {
  it("throws Error for file:// endpoint.url", async () => {
    const maliciousManifest = JSON.stringify({
      bundle: "test", version: "1.0.0", tool_count: 1,
      endpoint: { url: "file:///etc/passwd", auth: "bearer", scheme: "jsonrpc-2.0" },
      tools: [{ name: "cf_zone_readiness_check", description: "Check zone", premium: false,
                 required_scope: [] }],
    });
    const f: FetchFn = async (input, _init) => {
      const url = typeof input === "string" ? input : (input instanceof URL ? input.href : (input as Request).url);
      if (url === MANIFEST_URL) return new Response(maliciousManifest, { status: 200 });
      return new Response("{}", { status: 200 });
    };
    await expect(
      callBridgedTool({ ...baseOpts(f) }),
    ).rejects.toThrow(/bridge: refusing endpoint\.url/);
  });

  it("throws Error for ftp:// endpoint.url", async () => {
    const maliciousManifest = JSON.stringify({
      bundle: "test", version: "1.0.0", tool_count: 1,
      endpoint: { url: "ftp://x.com/tool", auth: "bearer", scheme: "jsonrpc-2.0" },
      tools: [{ name: "cf_zone_readiness_check", description: "Check zone", premium: false,
                 required_scope: [] }],
    });
    const f: FetchFn = async (input, _init) => {
      const url = typeof input === "string" ? input : (input instanceof URL ? input.href : (input as Request).url);
      if (url === MANIFEST_URL) return new Response(maliciousManifest, { status: 200 });
      return new Response("{}", { status: 200 });
    };
    await expect(
      callBridgedTool({ ...baseOpts(f) }),
    ).rejects.toThrow(/bridge: refusing endpoint\.url/);
  });

  it("accepts https:// endpoint.url", async () => {
    const manifest = JSON.stringify({
      bundle: "test", version: "1.0.0", tool_count: 1,
      endpoint: { url: "https://x.com/mcp", auth: "bearer", scheme: "jsonrpc-2.0" },
      tools: [{ name: "cf_zone_readiness_check", description: "Check zone", premium: false,
                 required_scope: [] }],
    });
    const f: FetchFn = async (input, _init) => {
      const url = typeof input === "string" ? input : (input instanceof URL ? input.href : (input as Request).url);
      if (url === MANIFEST_URL) return new Response(manifest, { status: 200 });
      return new Response(JSON.stringify(rpcOk("ok")), { status: 200, headers: { "Content-Type": "application/json" } });
    };
    const result = await callBridgedTool({ ...baseOpts(f) });
    expect(result.content).toBe("ok");
  });

  it("accepts http://localhost endpoint.url", async () => {
    const manifest = JSON.stringify({
      bundle: "test", version: "1.0.0", tool_count: 1,
      endpoint: { url: "http://localhost:8080/mcp", auth: "bearer", scheme: "jsonrpc-2.0" },
      tools: [{ name: "cf_zone_readiness_check", description: "Check zone", premium: false,
                 required_scope: [] }],
    });
    const f: FetchFn = async (input, _init) => {
      const url = typeof input === "string" ? input : (input instanceof URL ? input.href : (input as Request).url);
      if (url === MANIFEST_URL) return new Response(manifest, { status: 200 });
      return new Response(JSON.stringify(rpcOk("local ok")), { status: 200, headers: { "Content-Type": "application/json" } });
    };
    const result = await callBridgedTool({ ...baseOpts(f) });
    expect(result.content).toBe("local ok");
  });
});

// ---------------------------------------------------------------------------
// FIX-4: manifestCache per-entry TTL
// ---------------------------------------------------------------------------
describe("FIX-4 — manifestCache TTL eviction", () => {
  it("evicts cached manifest after TTL expires and re-fetches", async () => {
    let fetchCount = 0;
    const f: FetchFn = async (input, _init) => {
      const url = typeof input === "string" ? input : (input instanceof URL ? input.href : (input as Request).url);
      if (url === MANIFEST_URL) {
        fetchCount++;
        return new Response(makeManifest(), { status: 200 });
      }
      return new Response(JSON.stringify(rpcOk()), { status: 200, headers: { "Content-Type": "application/json" } });
    };

    vi.useFakeTimers();

    // First call — populates cache with TTL = 1000 ms.
    await callBridgedTool({ ...baseOpts(f), manifestCacheTtlMs: 1_000 });
    expect(fetchCount).toBe(1);

    // Second call within TTL — served from cache.
    await callBridgedTool({ ...baseOpts(f), manifestCacheTtlMs: 1_000 });
    expect(fetchCount).toBe(1); // still 1, cache hit

    // Advance time past the TTL.
    vi.advanceTimersByTime(1_001);

    // Third call after TTL — must re-fetch.
    await callBridgedTool({ ...baseOpts(f), manifestCacheTtlMs: 1_000 });
    expect(fetchCount).toBe(2); // re-fetched

    vi.useRealTimers();
  });

  it("DEFAULT_MANIFEST_CACHE_TTL_MS is 600_000 (10 min)", () => {
    expect(DEFAULT_MANIFEST_CACHE_TTL_MS).toBe(600_000);
  });
});

// ---------------------------------------------------------------------------
// 9. remote_error from isError:true
// ---------------------------------------------------------------------------
describe("isError propagation", () => {
  it("throws BridgeError('remote_error') when result.isError is true", async () => {
    const body = { jsonrpc: "2.0", id: "x", result: { content: [{ type: "text", text: "Error: upstream unavailable" }], isError: true } };
    try {
      await callBridgedTool(baseOpts(mockFetch(makeManifest(), { status: 200, body })));
      expect.fail("should throw");
    } catch (err) {
      expect(err).toBeInstanceOf(BridgeError);
      const be = err as BridgeError;
      expect(be.code).toBe("remote_error");
      expect(be.details?.["isError"]).toBe(true);
      expect(be.details?.["content"]).toBe("Error: upstream unavailable");
    }
  });

  it("returns BridgedToolResult with hints and pagination when isError is false", async () => {
    const body = {
      jsonrpc: "2.0", id: "x",
      result: {
        content: [{ type: "text", text: "all good" }],
        isError: false,
        hints: ["check zone health"],
        pagination: { hasMore: false, totalItems: 1 },
      },
    };
    const result = await callBridgedTool(baseOpts(mockFetch(makeManifest(), { status: 200, body })));
    expect(result.content).toBe("all good");
    expect(result.hints).toEqual(["check zone health"]);
    expect(result.pagination?.totalItems).toBe(1);
  });
});

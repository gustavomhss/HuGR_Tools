/**
 * Bridge reference implementation — TypeScript canonical source.
 * Your host ports this to Python: your-host/mcp_tools/http_proxy.py.
 * NO process.env reads. NO new npm deps. Built-in fetch/AbortController/crypto only.
 */

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

export interface CallBridgedToolOpts {
  manifestUrl: string;        // file:// path or http(s) URL to bundle manifest.json
  toolName: string;
  args: unknown;              // validated server-side via the tool's input_schema
  bearer: string;             // forwarded from the host (contextvar in Python port)
  callerScopes?: string[];    // if provided, deny locally when required_scope ⊄ callerScopes
  fetchImpl?: typeof fetch;   // DI for tests
  timeoutMs?: number;         // default 30_000
  retries?: number;           // default 1 (one retry on 5xx/network)
  manifestCacheTtlMs?: number; // per-entry TTL for manifestCache. default 600_000 (10 min). 0 to disable.
}

export interface BridgedToolResult {
  content: string;
  hints?: string[];
  pagination?: { totalItems?: number; shownItems?: number; offset?: number | string; nextCursor?: string; hasMore?: boolean };
}

export class BridgeError extends Error {
  constructor(
    public code: "manifest_load_failed" | "tool_not_in_bundle" | "scope_denied" | "auth_failed" | "timeout" | "transport" | "remote_error" | "invalid_response",
    message: string,
    public details?: Record<string, unknown>,
  ) { super(message); this.name = "BridgeError"; }
}

// ---------------------------------------------------------------------------
// Internal types
// ---------------------------------------------------------------------------

interface ManifestTool { name: string; required_scope?: string[] }
interface Manifest { endpoint: { url: string }; tools: ManifestTool[] }

// ---------------------------------------------------------------------------
// LRU eviction helpers
// ---------------------------------------------------------------------------

/**
 * Maximum number of manifests kept in the process-lifetime cache.
 * Each manifest is ~16.8 KB so 100 entries ≈ 1.7 MB.
 * Override for production deployments that need a larger cap by setting
 * MAX_MANIFEST_CACHE_SIZE to the desired value before importing this module.
 */
export const MAX_MANIFEST_CACHE_SIZE = 100;

/**
 * Read a value from an LRU Map, promoting the key to MRU position.
 * Uses JavaScript Map insertion-order semantics — no additional data structure needed.
 */
function lruGet<K, V>(cache: Map<K, V>, key: K): V | undefined {
  const value = cache.get(key);
  if (value !== undefined) {
    // Re-insert to mark as most-recently-used
    cache.delete(key);
    cache.set(key, value);
  }
  return value;
}

/**
 * Write a value into an LRU Map, evicting the least-recently-used entry
 * when the Map exceeds `max` entries.
 */
function lruSet<K, V>(cache: Map<K, V>, key: K, value: V, max: number): void {
  // If key already exists, re-insert at the end (MRU position)
  if (cache.has(key)) cache.delete(key);
  cache.set(key, value);
  // Evict LRU entries (first inserted) until size is within cap
  while (cache.size > max) {
    const firstKey = cache.keys().next().value;
    if (firstKey === undefined) break;
    cache.delete(firstKey);
  }
}

// ---------------------------------------------------------------------------
// Process-lifetime manifest cache (LRU-bounded, per-entry TTL)
// ---------------------------------------------------------------------------

/** Default TTL for cached manifest entries: 10 minutes. */
export const DEFAULT_MANIFEST_CACHE_TTL_MS = 600_000;

interface CachedManifestEntry {
  value: Manifest;
  expiresAt: number;
}

const manifestCache = new Map<string, CachedManifestEntry>();
// In-flight promises prevent double-fetch on concurrent cold-start calls.
const manifestInFlight = new Map<string, Promise<Manifest>>();

// TTL used by loadManifest — configurable via callBridgedTool opts.
let _manifestCacheTtlMs = DEFAULT_MANIFEST_CACHE_TTL_MS;

async function doLoadManifest(url: string, fetchImpl: typeof fetch): Promise<Manifest> {
  let raw: string;
  try {
    if (url.startsWith("file://")) {
      const { readFileSync } = await import("node:fs");
      raw = readFileSync(new URL(url), "utf8");
    } else {
      const res = await fetchImpl(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      raw = await res.text();
    }
  } catch (err) {
    throw new BridgeError("manifest_load_failed", `Failed to load manifest from ${url}: ${err}`, { cause: String(err) });
  }
  try { return JSON.parse(raw) as Manifest; }
  catch { throw new BridgeError("manifest_load_failed", `Manifest at ${url} is not valid JSON`); }
}

async function loadManifest(url: string, fetchImpl: typeof fetch): Promise<Manifest> {
  const now = Date.now();
  // TTL eviction: treat expired entries as cache misses.
  const entry = lruGet(manifestCache, url);
  if (entry !== undefined && now < entry.expiresAt) return entry.value;
  // Evict stale entry if present so lruSet starts fresh.
  if (entry !== undefined) manifestCache.delete(url);

  const existing = manifestInFlight.get(url);
  if (existing) return existing;
  const promise = doLoadManifest(url, fetchImpl)
    .then((m) => {
      lruSet(manifestCache, url, { value: m, expiresAt: Date.now() + _manifestCacheTtlMs }, MAX_MANIFEST_CACHE_SIZE);
      return m;
    })
    .finally(() => { manifestInFlight.delete(url); });
  manifestInFlight.set(url, promise);
  return promise;
}

// ---------------------------------------------------------------------------
// Single fetch attempt with AbortController timeout
// ---------------------------------------------------------------------------

async function attempt(url: string, bearer: string, payload: unknown, timeoutMs: number, fetchImpl: typeof fetch): Promise<{ status: number; body: unknown }> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${bearer}` },
      body: JSON.stringify(payload),
      signal: ctrl.signal,
    });
    let body: unknown;
    try { body = await res.json(); } catch { body = null; }
    return { status: res.status, body };
  } catch (err) {
    const isAbort = err instanceof Error && (err.name === "AbortError" || ctrl.signal.aborted);
    if (isAbort) throw new BridgeError("timeout", `Request timed out after ${timeoutMs}ms`);
    throw err;
  } finally { clearTimeout(t); }
}

// ---------------------------------------------------------------------------
// Main export
// ---------------------------------------------------------------------------

export async function callBridgedTool(opts: CallBridgedToolOpts): Promise<BridgedToolResult> {
  const { manifestUrl, toolName, args, bearer, callerScopes, fetchImpl = globalThis.fetch, timeoutMs = 30_000, retries = 1, manifestCacheTtlMs = DEFAULT_MANIFEST_CACHE_TTL_MS } = opts;
  // Apply per-call TTL config to the module-level variable before loading manifest.
  _manifestCacheTtlMs = manifestCacheTtlMs;

  // 1. Load manifest (cached)
  const manifest = await loadManifest(manifestUrl, fetchImpl);

  // 2. Find tool
  const tool = manifest.tools.find(t => t.name === toolName);
  if (!tool) throw new BridgeError("tool_not_in_bundle", `Tool "${toolName}" not found in bundle at ${manifestUrl}`, { available: manifest.tools.map(t => t.name) });

  // 3. Local scope check
  if (callerScopes !== undefined && tool.required_scope?.length) {
    const has = new Set(callerScopes);
    const missing = tool.required_scope.filter(s => !has.has(s));
    if (missing.length) throw new BridgeError("scope_denied", `Missing required scopes for "${toolName}": ${missing.join(", ")}`, { required: tool.required_scope, missing });
  }

  // 4. Build JSON-RPC payload
  const endpointUrl = manifest.endpoint.url;

  // FIX-3: Validate endpoint.url scheme/host before any fetch.
  // Only https:// or http://localhost / http://127.0.0.1 are allowed.
  (() => {
    let parsed: URL;
    try { parsed = new URL(endpointUrl); }
    catch { throw new Error(`bridge: refusing endpoint.url ${endpointUrl} — only https:// or http://localhost allowed`); }
    const ok =
      parsed.protocol === "https:" ||
      (parsed.protocol === "http:" && (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1"));
    if (!ok) {
      throw new Error(`bridge: refusing endpoint.url ${endpointUrl} — only https:// or http://localhost allowed`);
    }
  })();

  const payload = { jsonrpc: "2.0", id: crypto.randomUUID(), method: "tools/call", params: { name: toolName, arguments: args } };

  // 5-6. Fetch with retry on 5xx / network error
  const maxAttempts = 1 + Math.max(0, retries);
  let lastErr: unknown;
  for (let i = 0; i < maxAttempts; i++) {
    try {
      const { status, body } = await attempt(endpointUrl, bearer, payload, timeoutMs, fetchImpl);

      if (status === 401) throw new BridgeError("auth_failed", "Auth failed (HTTP 401).", { endpointUrl });
      if (status >= 500) {
        if (i + 1 < maxAttempts) { lastErr = new BridgeError("remote_error", `HTTP ${status} (attempt ${i+1})`); continue; }
        throw new BridgeError("remote_error", `HTTP ${status} after ${maxAttempts} attempt(s)`, { status });
      }
      if (status >= 400) throw new BridgeError("remote_error", `HTTP ${status} from ${endpointUrl}`, { status });

      // 8. Parse JSON-RPC
      const b = body as Record<string, unknown> | null;
      if (!b || typeof b !== "object") throw new BridgeError("invalid_response", "Response is not a JSON object");
      if ("error" in b && b["error"] !== undefined) throw new BridgeError("remote_error", `JSON-RPC error: ${JSON.stringify(b["error"])}`, { jsonRpcError: b["error"] as Record<string, unknown> });

      const result = b["result"] as Record<string, unknown> | undefined;
      if (!result || !Array.isArray(result["content"]) || typeof (result["content"] as Array<Record<string, unknown>>)[0]?.["text"] !== "string") {
        throw new BridgeError("invalid_response", "Worker response missing result.content[0].text.", { body: b });
      }
      const content = result["content"] as Array<Record<string, unknown>>;
      const text = content[0]["text"] as string;
      if (result["isError"] === true) {
        throw new BridgeError("remote_error", "Tool handler returned a degraded error result.", {
          isError: true,
          content: text,
          hints: result["hints"] as string[] | undefined,
        });
      }

      // 9. Map to BridgedToolResult
      const out: BridgedToolResult = { content: text };
      const hints = result["hints"] as string[] | undefined;
      const pagination = result["pagination"] as BridgedToolResult["pagination"] | undefined;
      if (hints !== undefined) out.hints = hints;
      if (pagination !== undefined) out.pagination = pagination;
      return out;

    } catch (err) {
      if (err instanceof BridgeError) throw err;
      lastErr = err;
      if (i + 1 < maxAttempts) continue;
      throw new BridgeError("transport", `Network error after ${maxAttempts} attempt(s): ${err}`, { cause: String(err) });
    }
  }
  throw lastErr ?? new BridgeError("transport", "Unexpected loop exit");
}

/** Clear process-lifetime manifest cache. Exposed for test isolation only. */
export function _clearManifestCache(): void { manifestCache.clear(); manifestInFlight.clear(); _manifestCacheTtlMs = DEFAULT_MANIFEST_CACHE_TTL_MS; }

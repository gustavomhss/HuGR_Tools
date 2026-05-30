# Bridge Reference Implementation

**This is the canonical TypeScript reference implementation** of the HTTP federation bridge between the host (Python/FastMCP) and HuGR Toolkit Workers (TS/Cloudflare Workers).

The production bridge lives in: `your-host/mcp_tools/http_proxy.py`

---

## What this is

**Cache note:** `callBridgedTool` keeps a process-lifetime in-memory LRU cache of loaded manifests. The cache is bounded to `MAX_MANIFEST_CACHE_SIZE` entries (default **100**, ≈ 1.7 MB). This is configurable — production deployments that serve more than 100 distinct bundles should set a larger cap. Hot-cache behaviour (under the cap) is identical to an unbounded Map. The Python port mirrors this with `collections.OrderedDict`-based LRU (`proxy.py:MAX_MANIFEST_CACHE_SIZE`).

`proxy.ts` exports `callBridgedTool(opts)` — the single function the the host port mirrors 1:1 in Python. It:

1. Loads a `manifest.json` (file or HTTP URL) and caches it for the process lifetime.
2. Finds the requested tool; raises `BridgeError("tool_not_in_bundle")` if absent.
3. Optionally checks caller scopes against `tool.required_scope`; raises `BridgeError("scope_denied")` if insufficient.
4. POSTs a JSON-RPC 2.0 `tools/call` to `manifest.endpoint.url` with `Authorization: Bearer <bearer>`.
5. Wraps fetch with `AbortController` + configurable timeout.
6. Retries once on 5xx or network errors (configurable via `retries`).
7. Maps the response to `BridgedToolResult`. If `result.isError === true`, raises `BridgeError("remote_error")` so the host can distinguish handler success from graceful degradation.

---

## Smoke CLI

Run a real tool call against any deployed Worker (or `wrangler dev`):

```bash
# Show help
pnpm bridge:smoke -- --help

# Call a tool against a locally running Worker
pnpm bridge:smoke -- \
  --bundle cloudflare \
  --tool cf_zone_readiness_check \
  --args '{"zone_id":"abc123"}' \
  --bearer dev-token \
  --url-override http://localhost:8787/mcp

# Call against a deployed Worker (manifest.endpoint.url must be populated)
pnpm bridge:smoke -- \
  --bundle cloudflare \
  --tool cf_zone_readiness_check \
  --args '{"zone_id":"abc123"}' \
  --bearer <your-token>
```

Bearer token resolution order: `--bearer` flag > `HUGR_BEARER` env var.

Exit codes: `0` success · `1` missing args · `2` BridgeError · `3` unexpected error.

---

## Tests

```bash
pnpm vitest run scripts/bridge-reference/
```

15 test cases cover: success, hints/pagination propagation, timeout, 401, 5xx retry, network retry, scope_denied, tool_not_in_bundle, invalid_response, isError propagation, in-flight dedup (W8), LRU eviction (W11).

---

## Function contract

```ts
export async function callBridgedTool(opts: CallBridgedToolOpts): Promise<BridgedToolResult>;
```

See `proxy.ts` for the full type definitions. The `BridgeError` codes are **frozen by contract** — the Python port mirrors them exactly.

---

## Porting to Python (`mcp_tools/http_proxy.py`)

Map each concept directly:

| TS | Python |
|---|---|
| `manifestCache` (LRU Map, cap 100) | `OrderedDict` + `_lru_get` / `_lru_set` |
| `MAX_MANIFEST_CACHE_SIZE` | `MAX_MANIFEST_CACHE_SIZE` (same default) |
| `loadManifest` | `async def _load_manifest(url)` |
| `AbortController` + timeout | `httpx.AsyncClient(timeout=...)` |
| `crypto.randomUUID()` | `str(uuid4())` |
| `BridgeError` codes | identical string constants |
| `callerScopes` check | same set-containment logic |
| `retries` loop | `for attempt in range(1 + retries)` |

Bearer token source: read from `contextvars.ContextVar` set by the host's auth gate (Q3 decision).

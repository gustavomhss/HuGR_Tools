# CORS Policy

**Audience:** Engineers onboarding to the toolkit, the host maintainer, on-call engineers.
**Code refs:** `packages/kernel/src/mcp/cors.ts`, `packages/kernel/src/mcp/server.ts`,
`packages/kernel/src/mcp/types.ts`.

---

## Default — `corsOrigins: []`

All Workers ship with `corsOrigins: []` (explicit empty allow-list) which:

- Rejects all cross-origin preflight requests (OPTIONS → 403). Internally:
  `resolveOrigin(requestOrigin, [])` always returns `null` → `corsPreflightResponse`
  returns a bare `new Response(null, { status: 403 })`.
- Does NOT emit `Access-Control-Allow-Origin` on regular (non-preflight) response
  bodies when an `Origin` header is present. The JSON body is still returned; only
  the CORS header is absent.
- Allows same-origin and headerless callers (CLI, server-to-server, `curl`) through.
  These callers do not send an `Origin` header, so the CORS path is never entered.

This is the correct default for our deployment model — the host Python calls us
server-to-server via `httpx.AsyncClient`. No browser MCP client is expected.

### What `corsOrigins: []` is NOT

It is not a firewall. Any client that skips the `Origin` header (all server-to-server
HTTP clients) reaches the JSON-RPC handler normally. The `corsOrigins` setting only
gates cross-origin *browser* requests by controlling whether CORS headers are emitted.

---

## Kernel type

`ServerConfig.corsOrigins` is typed `string[] | "*"` (optional). When omitted, the
kernel defaults to `"*"` and emits a `console.warn` if the environment looks like
production. **Never omit it in production Workers** — always pass `[]` or an explicit
allow-list.

```ts
// packages/kernel/src/mcp/types.ts (excerpt)
corsOrigins?: string[] | "*";
// default: "*" (kernel fallback) — but emits startup warning in production.
// Production Workers MUST set this explicitly.
```

---

## Cloudflare pilot — current setting

```ts
// packages/cloudflare/src/server.ts
export const server = createServer<CloudflareClient>({
  corsOrigins: [],          // blocks all cross-origin browser preflight
  corsHeaders: ["CF-API-TOKEN"],  // allowed request headers beyond default
  ...
});
```

All 37 toolkit packages follow the same pattern.

---

## If browser callers are needed

Override per environment in `wrangler.toml`:

```toml
[env.dev]
[env.dev.vars]
HUGR_CORS_ORIGINS = "https://app.example.com,https://localhost:5173"
```

And in your `server.ts`, parse the env var (codemod not yet applied uniformly):

```ts
const corsOrigins = env.HUGR_CORS_ORIGINS
  ? (env.HUGR_CORS_ORIGINS as string).split(",").map(s => s.trim())
  : [];

createServer({ ..., corsOrigins });
```

This is currently a **manual customization** — a future PR could add
`HUGR_CORS_ORIGINS` env support uniformly across all packages.

---

## Security notes

- `"*"` (wildcard) is never used in production Workers. The kernel logs a warning
  at startup when it detects `"*"` in a production-like environment.
- The `Vary: Origin` header is set automatically when an explicit allow-list is used
  (non-wildcard), preventing cache poisoning by downstream CDNs.
- Per-tool authentication (`inlineJwtIdentity` / `hugrAuthIdentity`) runs **after**
  CORS; a blocked preflight never reaches authentication.

---

## References

- CORS implementation: `packages/kernel/src/mcp/cors.ts`
- Server config type: `packages/kernel/src/mcp/types.ts` (`ServerConfig.corsOrigins`)
- Cloudflare pilot server: `packages/cloudflare/src/server.ts`
- Security doc: `docs/SECURITY.md`

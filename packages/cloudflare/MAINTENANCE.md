# @hugr/cloudflare -- Maintenance Guide

This document covers how to maintain, extend, and operate the Cloudflare MCP server.

---

## How to Add a New Tool

Adding a tool requires changes to **6 locations**. Use an existing tool (e.g., `tl_zone_readiness_check`) as a template.

### Step 1: Create the tool directory

```
src/tools/tl_<tool_name>/
  handler.ts       # Main handler logic
  handler.test.ts  # Smoke test
  schema.ts        # Zod input schema
  types.ts         # TypeScript interfaces
```

### Step 2: Define the Zod schema (`schema.ts`)

```typescript
import { z } from "zod";

export const MyNewToolInput = z.object({
  account_id: z.string().describe("Cloudflare account ID"),
  // ... other params
});

export type MyNewToolParams = z.infer<typeof MyNewToolInput>;
```

### Step 3: Define API response types (`types.ts`)

```typescript
import type { MyNewToolParams } from "./schema.js";
export type { MyNewToolParams };

export interface SomeApiResult {
  id: string;
  name: string;
  // ...
}
```

### Step 4: Write the handler (`handler.ts`)

Follow this structure exactly:

```typescript
import type { ToolHandler, ToolContext } from "../../server.js";
import { MyNewToolInput } from "./schema.js";
import type { MyNewToolParams, SomeApiResult } from "./types.js";
import { formatCSV } from "../../formatter/output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import type { CloudflareResponse } from "../../cloudflare/client.js";

// Fetch helpers
async function fetchSomething(ctx: ToolContext, params: MyNewToolParams): Promise<CloudflareResponse<SomeApiResult[]>> {
  return ctx.cloudflare.get<SomeApiResult[]>(`/accounts/${params.account_id}/something`);
}

// Transform helpers
function transformData(raw: SomeApiResult[]): Record<string, string>[] {
  return raw.map((item) => ({
    "ID": item.id,
    "Name": item.name,
  }));
}

// Handler — signature is ALWAYS (rawParams, ctx)
export const myNewToolHandler: ToolHandler = async (rawParams, ctx) => {
  const params = rawParams as unknown as MyNewToolParams;

  // Fetch
  const response = await fetchSomething(ctx, params);
  const items = response.result ?? [];
  if (items.length === 0) {
    throw noDataError("something", `account ${params.account_id}`);
  }

  // Transform
  const rows = transformData(items);

  // Format
  const budget = getTokenBudget("concise");
  const csv = formatCSV(["ID", "Name"], rows);
  const content = `Found ${items.length} items\n\n${csv}`;
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, items.length, rows.length, 0);

  // Hints
  const hints = ["Hint about what the data means"];

  return { content: trimmed, hints, pagination };
};

void MyNewToolInput;  // ensures schema import is not tree-shaken
```

**Critical invariants for the handler:**
- Signature is `(rawParams, ctx)` -- rawParams first, ctx second.
- `noDataError()` always takes 2 arguments: `(resource, context)`.
- `enforceTokenBudget()` always takes 5 arguments: `(content, budget, totalItems, shownItems, offset)`.
- `getTokenBudget()` always takes 1 argument: `("concise")` or `("detailed")`.
- CSV keys in `Record<string, string>[]` must match the headers array passed to `formatCSV()`.
- End the file with `void MyNewToolInput;` to prevent the import from being removed.

### Step 5: Register the schema (`src/schemas/index.ts`)

Add the import and entry to `TOOL_SCHEMAS`:

```typescript
import { MyNewToolInput } from "../tools/tl_my_new_tool/schema.js";

// In TOOL_SCHEMAS object:
cf_my_new_tool: MyNewToolInput,
```

Also add the tool name to the `ToolName` type union.

### Step 6: Register the handler (`src/server.ts`)

Add import and `registerTool()` call:

```typescript
import { myNewToolHandler } from "./tools/tl_my_new_tool/handler.js";

registerTool("cf_my_new_tool", myNewToolHandler);
```

### Step 7: Add the description (`src/tools/descriptions.ts`)

Follow the gold-standard pattern:

```typescript
cf_my_new_tool: `One-line description of what it does.

USE this tool when:
- Scenario 1
- Scenario 2

DO NOT USE when:
- Alternative scenario (use cf_other_tool)

TRIGGER PATTERNS: "keyword1", "keyword2", "keyword3"`,
```

### Step 8: Write the smoke test (`handler.test.ts`)

```typescript
import { describe, it, expect, vi, afterEach } from "vitest";
import { myNewToolHandler } from "./handler.js";
import { CloudflareClient } from "../../cloudflare/client.js";
import type { ToolContext } from "../../server.js";
import { ToolExecutionError } from "../../formatter/errors.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

function mockCfApi() {
  return vi.fn(async () => {
    return new Response(JSON.stringify({
      success: true, errors: [], messages: [],
      result: [],
      result_info: { page: 1, per_page: 20, count: 0, total_count: 0 },
    }), { status: 200, headers: { "Content-Type": "application/json" } });
  });
}

function makeCtx(): ToolContext {
  return { cloudflare: new CloudflareClient({ apiToken: "test-token-long-enough-for-validation-check" }) };
}

describe("tl_my_new_tool", () => {
  it("returns valid ToolResult with empty API data", async () => {
    globalThis.fetch = mockCfApi();
    try {
      const result = await myNewToolHandler({ account_id: "test" }, makeCtx());
      expect(typeof result.content).toBe("string");
      expect(result.content.length).toBeGreaterThan(0);
      expect(Array.isArray(result.hints)).toBe(true);
    } catch (error) {
      expect(error).toBeInstanceOf(ToolExecutionError);
    }
  });
});
```

### Step 9: Decide on tier (free or premium)

If the tool should be free, add its name to `FREE_TOOLS` in `src/constants.ts`:

```typescript
export const FREE_TOOLS = [
  // ...existing tools...
  "cf_my_new_tool",
] as const;
```

If not listed in `FREE_TOOLS`, the tool is premium by default.

### Step 10: Verify

```bash
npm run typecheck    # Zero errors
npm test             # All tests pass, count increased by 1
```

The `server.test.ts` assertion `expect(tools.length).toBe(84)` must be updated to `85`.

---

## How to Update an Existing Tool

### Changing the input schema

1. Edit `src/tools/tl_<tool_name>/schema.ts`
2. Update `types.ts` if the params type changed
3. Update `handler.ts` to use new fields
4. Run `npm run typecheck` to catch type errors

### Changing the handler logic

1. Edit `src/tools/tl_<tool_name>/handler.ts`
2. Update the test if behavior changed
3. Run `npm test`

### Changing API endpoints

1. Update fetch helpers in `handler.ts`
2. Update types in `types.ts` to match new response shapes
3. Run `npm run typecheck && npm test`

### Changing the description

Edit `src/tools/descriptions.ts`. No other files need changes.

---

## How to Change the Free/Premium Split

Edit `FREE_TOOLS` in `src/constants.ts`. The array controls which tools free-tier users can access. Any tool NOT in the array requires Pro tier or higher.

```typescript
export const FREE_TOOLS = [
  "cf_zone_readiness_check",
  // add or remove tool names here
] as const;
```

Rate limiting enforces this at runtime in `src/middleware/rateLimit.ts`. No code changes needed beyond editing the array.

---

## How to Run Tests

```bash
# Run all tests (177 tests across 91 files)
npm test

# Watch mode
npm run test:watch

# With coverage
npm run test:coverage
```

**Test structure:**
- `src/server.test.ts` -- MCP protocol, auth, Zod validation, error handling (11 tests)
- `src/e2e.test.ts` -- Full MCP flow with mocked Cloudflare API (4 tests)
- `src/cloudflare/*.test.ts` -- Client, retry, circuit breaker (infrastructure tests)
- `src/formatter/*.test.ts` -- Output formatting, error classification
- `src/middleware/*.test.ts` -- Auth, rate limiting
- `src/tools/tl_*/handler.test.ts` -- 84 handler smoke tests (1 test each)

---

## How to Deploy

### Production deploy

```bash
npm run deploy  # runs: wrangler deploy
```

### Set secrets

**Credential model: BYOK.** The Cloudflare API token is **not** stored on the worker — each
caller sends their own token in the per-request `CF-API-TOKEN` header, and the worker fails
closed (`"Missing Cloudflare credentials"`) when it is absent. There is **no
`wrangler secret put CLOUDFLARE_API_TOKEN`**. The only worker config to set is the toolkit's
own auth / mode:

```bash
wrangler secret put HUGR_INLINE_HMAC_SECRET  # dev inline-JWT auth secret
wrangler secret put HUGR_DEV_MODE            # set to "false" for production
```

### Verify deployment

```bash
curl -X POST https://hugr-cloudflare.<subdomain>.workers.dev/mcp \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer <hugr-key>" \
  -d '{"method":"initialize","id":1}'
```

Expected: `200 OK` with `protocolVersion: "2024-11-05"`.

---

## How to Validate Against Real Cloudflare API

The handler smoke tests use mocked fetch. To validate against the real API (BYOK — the
Cloudflare token is sent as the `CF-API-TOKEN` request header, never stored on the worker):

1. Set up `.dev.vars` (worker auth only — **no provider token here**):
   ```
   HUGR_DEV_MODE=true
   ```

2. Start the dev server: `npm run dev`

3. Send a real tool call, passing your Cloudflare token in the `CF-API-TOKEN` header:
   ```bash
   curl -X POST http://localhost:8787/mcp \
     -H "Content-Type: application/json" \
     -H "Authorization: Bearer dev-token" \
     -H "CF-API-TOKEN: <real-cloudflare-token>" \
     -d '{
       "method": "tools/call",
       "params": {
         "name": "cf_zone_readiness_check",
         "arguments": { "domain_name": "example.com" }
       },
       "id": 1
     }'
   ```

4. The `VALIDATION_REPORT.md` documents that all 257 unique API endpoints across 84 tools have been verified against the Cloudflare OpenAPI v4 spec (1,714 paths). All tools passed.

---

## Common Issues and Troubleshooting

### "Circuit breaker open for /zones"

The circuit breaker trips after 5 consecutive failures to the same endpoint. It resets after 60 seconds. Common causes:
- Invalid or expired Cloudflare API token
- Cloudflare API outage (check https://www.cloudflarestatus.com/)
- Hitting Cloudflare's own rate limits (1,200 req / 5 min)

### "Missing HuGR API key"

The server requires an `Authorization: Bearer <key>` header. In development, set `HUGR_DEV_MODE=true` in `.dev.vars` or wrangler secrets to accept any token.

### "Tool requires Pro tier"

Free-tier users can only call the 25 tools listed in `FREE_TOOLS`. Either upgrade the user's tier or add the tool to the free list.

### TypeScript errors after adding a tool

Ensure all 6 registration points are updated:
1. `src/tools/tl_<name>/schema.ts` -- schema exists
2. `src/tools/tl_<name>/types.ts` -- types exist
3. `src/tools/tl_<name>/handler.ts` -- handler exists
4. `src/schemas/index.ts` -- schema imported and added to `TOOL_SCHEMAS`
5. `src/server.ts` -- handler imported and `registerTool()` called
6. `src/tools/descriptions.ts` -- description added

### Tests fail with "expected 84 tools but got N"

Update the assertion in `src/server.test.ts` line 58 to match the new tool count.

---

## Architecture Decisions

### Why no convenience methods on CloudflareClient?

The Cloudflare API has 1,714 paths. Maintaining typed convenience methods for even the 257 endpoints we use would be a massive surface area. Instead, handlers call generic methods directly:

```typescript
ctx.cloudflare.get<ZoneApiResult[]>("/zones", { name: domain });
```

This trades some type safety (the `as unknown` casts) for dramatically reduced maintenance burden.

### Why `as unknown` casts in handlers?

77 handlers cast API responses via `as unknown as SomeType`. This is because `CloudflareClient.get<T>()` returns the parsed JSON as `T`, but TypeScript cannot verify the runtime shape. The types in `types.ts` document the expected shapes. Replacing these with runtime validation (e.g., Zod parsing of responses) is future work.

### Why ToolExecutionError is not retried?

`ToolExecutionError` represents business/auth errors (invalid token, no data found, tier restriction). These are definitionally non-retryable. The retry logic in `withRetry()` immediately re-throws any `ToolExecutionError` without counting it as a retry attempt. Only transient errors (429, 5xx, timeout, network) trigger retries.

### Why in-memory rate limiting?

The rate limiter uses an in-memory `Map` with 24-hour sliding windows. This works because Cloudflare Workers instances are short-lived and rate limiting is per-instance. For production with sticky sessions or durable state, migrate to Cloudflare Durable Objects or KV.

### Why `void SchemaImport` at end of handlers?

The `void MyToolInput;` line at the end of each handler prevents TypeScript/bundler tree-shaking from removing the schema import. The schema must be imported so that `schemas/index.ts` can re-export it, but the handler only uses the inferred params type, not the Zod object directly.

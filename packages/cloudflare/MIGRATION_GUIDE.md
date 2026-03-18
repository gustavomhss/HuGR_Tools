# Tool Migration Guide — Context Snapshot for Agents

## What you're doing
Migrating FORGE-generated Cloudflare tool handlers from `packages/forge/codegen/b2/tl_*/` to `packages/cloudflare/src/tools/tl_*/`.

## Source and Target
- **SOURCE**: `packages/forge/codegen/b2/tl_<tool_id>/handler.ts` (+ schema.ts, types.ts)
- **TARGET**: `packages/cloudflare/src/tools/tl_<tool_id>/handler.ts` (+ schema.ts, types.ts)

## Proven migration pattern (from tl_model_catalog_explorer)

### 1. Copy schema.ts and types.ts AS-IS
They have no external import path dependencies. Just copy them.

### 2. Transform handler.ts — these EXACT changes:

#### A. Fix imports (paths are 2 levels deep now)
```
BEFORE: import type { ToolHandler, ToolContext } from "../server.js";
AFTER:  import type { ToolHandler, ToolContext } from "../../server.js";

BEFORE: import { formatCSV } from "../formatter/output.js";
AFTER:  import { formatCSV } from "../../formatter/output.js";

BEFORE: import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../formatter/budget.js";
AFTER:  import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../formatter/output.js";

BEFORE: import { noDataError } from "../errors.js";
AFTER:  import { noDataError } from "../../formatter/errors.js";
```

#### B. Replace ctx.datadog.request() calls
```
BEFORE: ctx.datadog.request("GET", `/path/${id}`, params) as any
AFTER:  (await ctx.cloudflare.get<unknown>(`/path/${id}`, params)).result

BEFORE: ctx.datadog.request("POST", `/path/${id}`, body) as any
AFTER:  (await ctx.cloudflare.post<unknown>(`/path/${id}`, body)).result
```

**CRITICAL**: Some handlers wrap the full response (with success/result/errors envelope).
If the FORGE code does `return ctx.datadog.request(...) as any` and the return type
expects the full envelope (with .result, .success, etc.), then DON'T extract .result:
```
// When return type is the full envelope:
BEFORE: return ctx.datadog.request("GET", path, params) as any;
AFTER:  return await ctx.cloudflare.get<unknown>(path, params);

// When return type is just the data:
BEFORE: const data = ctx.datadog.request("GET", path, params) as any;
AFTER:  const data = (await ctx.cloudflare.get<unknown>(path, params)).result;
```

Look at what the caller does with the return value to decide.

#### C. Fix handler signature
```
BEFORE: export const xHandler: ToolHandler = async (ctx, rawParams) => {
AFTER:  export const xHandler: ToolHandler = async (rawParams, ctx) => {
```
The gold standard is (rawParams, ctx). Note: fetch helper functions that receive ctx as first param are FINE — only the exported handler signature changes.

#### D. Fix budget function calls
```
BEFORE: getTokenBudget()           → AFTER: getTokenBudget("concise")
BEFORE: getMaxResults()            → AFTER: getMaxResults("concise")
BEFORE: getMaxResults(budget, 40)  → AFTER: getMaxResults("concise")
BEFORE: enforceTokenBudget(content, budget)
AFTER:  enforceTokenBudget(content, budget, totalItems, shownItems, 0)
```
For enforceTokenBudget, you need to find appropriate values for totalItems and shownItems
from the handler logic (usually the array length before and after slicing).

#### E. Fix noDataError calls
```
BEFORE: noDataError("some message")           // 1 arg
AFTER:  noDataError("resource name", "context") // 2 args: (resource, context)
```

#### F. Fix CSV rows — if handler uses typed Row interfaces with camelCase keys
The original FORGE code often creates `{ modelName: x, task: y }` then casts to
`Record<string, string>[]`. But formatCSV uses header strings as keys.
Fix: build `Record<string, string>` inline with keys matching the CSV headers.
```
BEFORE:
const rows: MyRow[] = data.map(d => ({ modelName: d.name, task: d.type }));
formatCSV(["Model Name", "Task"], rows as unknown as Record<string, string>[]);

AFTER:
const rows: Record<string, string>[] = data.map(d => ({
  "Model Name": d.name,
  "Task": d.type,
}));
formatCSV(["Model Name", "Task"], rows);
```

#### G. Remove all `as any` — replace with proper types
- `as any` on API responses → use `.result` accessor from CloudflareResponse
- `as any` on function params → use `as unknown` if truly needed, or fix the type
- `as unknown as Record<string, string>[]` on CSV rows → fix with proper Record keys

#### H. Some handlers have non-standard patterns
- `tl_waf_incident_triage`: Defines its own `CfApi` interface and uses `api.request()`.
  Replace with `ctx.cloudflare.get()` directly.
- Some handlers use `const path = \`...\`; ctx.datadog.request("GET", path, {})`.
  Same transformation: `(await ctx.cloudflare.get<unknown>(path, {})).result`

### 3. Remove dead types from types.ts
If the handler no longer uses Row types (because CSV rows are now inline Records),
remove the unused interfaces from types.ts.

### 4. Add import for CloudflareResponse if handler needs the envelope type
```typescript
import type { CloudflareResponse } from "../../cloudflare/client.js";
```

## Quality standards (MUST pass)
- Zero `as any`
- Zero `ctx.datadog` references
- All imports resolve (../../server.js, ../../formatter/output.js, ../../formatter/errors.js)
- Handler signature is (rawParams, ctx) not (ctx, rawParams)
- `npx tsc --noEmit` compiles with zero errors

## Infrastructure reference
- ToolHandler = (params: Record<string, unknown>, ctx: ToolContext) => Promise<ToolResult>
- ToolContext = { cloudflare: CloudflareClient }
- CloudflareClient.get<T>(path, params?) returns Promise<CloudflareResponse<T>>
- CloudflareResponse<T> = { success, errors, messages, result: T, result_info? }
- ToolResult = { content: string, hints: string[], pagination?: PaginationInfo }
- noDataError(resource: string, context: string) — 2 args
- enforceTokenBudget(content, budget, totalItems, shownItems, offset) — 5 args
- getTokenBudget(detail: "concise" | "detailed") — 1 arg
- getMaxResults(detail: "concise" | "detailed") — 1 arg
- formatCSV(headers: string[], rows: Record<string, string>[]) — keys must match headers

# Dashboards Package — Implementation Plan

## Overview

12 tools (3 FREE, 9 PRO) | 9 Datadog GET APIs | ~40 files | ~40 tests expected

---

## PHASE 0: Shared Infrastructure Changes

Changes in `packages/shared/` that MUST land before any dashboards code.
T0.1 + T0.2 + T0.3 are in the same files — execute atomically to avoid TS compile errors.

### T0.1 — Add `DatadogApiName` entries

**File**: `packages/shared/src/types/index.ts`
**Change**: Add to `DatadogApiName` union type:

```
"dashboards" | "dashboard_lists" | "embeds"
```

### T0.2 — Add rate limits, cache TTLs, and FREE_TOOLS

**File**: `packages/shared/src/constants.ts`

```typescript
// RATE_LIMITS additions:
dashboards: 60,
dashboard_lists: 60,
embeds: 60,

// CACHE_TTLS additions:
dashboards: 300,
dashboard_lists: 3_600,
embeds: 3_600,

// FREE_TOOLS additions:
"dashboard_list",
"dashboard_detail",
"dashboard_widgets",
```

### T0.3 — Add 9 DatadogClient methods

**File**: `packages/shared/src/datadog/client.ts`

All GET-only. No POST/PUT/DELETE (INV-S001).

**IMPORTANT**: `listDashboards` uses an options object (not positional booleans) because
`filter[shared]` and `filter[deleted]` are mutually exclusive per Datadog docs.
Only include the param in the request when the value is explicitly set.

```typescript
// --- Dashboards API ---

// Options object avoids positional boolean ambiguity and enforces mutual exclusivity
async listDashboards(options?: {
  filterShared?: boolean;
  filterDeleted?: boolean;
  count?: number;
  start?: number;
}): Promise<unknown>
  → GET /v1/dashboard
  → params: filter[shared] (only if set), filter[deleted] (only if set), count, start
  → NOTE: filter[shared] and filter[deleted] are MUTUALLY EXCLUSIVE — never send both

async getDashboard(id: string): Promise<unknown>
  → GET /v1/dashboard/{id}

// --- Shared Dashboards API ---
async getSharedDashboard(token: string): Promise<unknown>
  → GET /v1/dashboard/public/{token}

async getSharedDashboardInvites(token: string, pageSize?: number, pageNumber?: number): Promise<unknown>
  → GET /v1/dashboard/public/{token}/invitations  (PLURAL — not /invitation)
  → params: page_size, page_number

// --- Dashboard Lists API ---
async listDashboardLists(): Promise<unknown>
  → GET /v1/dashboard/lists/manual

async getDashboardList(id: number): Promise<unknown>
  → GET /v1/dashboard/lists/manual/{id}

async getDashboardListItems(listId: number): Promise<unknown>
  → GET /v2/dashboard/lists/manual/{id}/dashboards

// --- Embeddable Graphs API (legacy — may be deprecated) ---
async listEmbeds(): Promise<unknown>
  → GET /v1/graph/embed

async getEmbed(id: string): Promise<unknown>
  → GET /v1/graph/embed/{id}
```

**Implementation notes for `listDashboards`:**
```typescript
async listDashboards(options?: {
  filterShared?: boolean; filterDeleted?: boolean; count?: number; start?: number;
}): Promise<unknown> {
  const params: Record<string, string> = {};
  if (options?.filterShared !== undefined) params["filter[shared]"] = String(options.filterShared);
  if (options?.filterDeleted !== undefined) params["filter[deleted]"] = String(options.filterDeleted);
  if (options?.count !== undefined) params["count"] = String(options.count);
  if (options?.start !== undefined) params["start"] = String(options.start);
  return this.get("/v1/dashboard", params);
}
```

All path parameters MUST use `encodeURIComponent()`.

### T0.4 — Verify ALL existing packages compile and tests pass

1. Run `tsc --noEmit` in **each** package (shared, core, apm, logs, monitors) — workspace-wide typecheck.
   This catches type-level breakage from extending `DatadogApiName` union that wouldn't surface in vitest.
2. Run `npx vitest run` for core, apm, logs, monitors. Must be 0 regressions.

**GATE G0**: `DatadogApiName` type compiles across all packages, RATE_LIMITS/CACHE_TTLS have all keys,
FREE_TOOLS has 3 dashboards entries, client has 9 new methods, all existing tests pass, workspace `tsc --noEmit` clean.

---

## PHASE 1: Package Scaffold

### T1.1 — package.json

**File**: `packages/dashboards/package.json`

Clone monitors package.json. Name: `@hugr-datadog/dashboards`.

### T1.2 — tsconfig.json

**File**: `packages/dashboards/tsconfig.json`

Exact clone of monitors tsconfig.json (strict: true, noUncheckedIndexedAccess: true).

### T1.3 — vitest.config.ts

**File**: `packages/dashboards/vitest.config.ts`

Clone monitors vitest.config.ts. Include path: `packages/dashboards/test/**/*.test.ts`

### T1.4 — index.ts (Worker entry)

**File**: `packages/dashboards/src/index.ts`

```typescript
// hugr-datadog-dashboards — Dashboards & Lists MCP server

export default {
  async fetch(request: Request, env: Record<string, unknown>): Promise<Response> {
    const { handleRequest } = await import("./server.js");
    return handleRequest(request, env);
  },
};
```

### T1.5 — Create directory structure

```
packages/dashboards/
├── src/
│   ├── index.ts
│   ├── server.ts
│   ├── schemas/
│   │   └── index.ts
│   └── tools/
│       ├── helpers.ts
│       ├── descriptions.ts
│       └── [12 handler files]
└── test/
    └── tools/
        ├── testHelpers.ts
        └── [12 test files]
```

**GATE G1**: Directories exist. Scaffold files compile.

---

## PHASE 2: Schemas, Descriptions, Helpers

### T2.1 — Zod Schemas (12 tools)

**File**: `packages/dashboards/src/schemas/index.ts`

**Pattern** (canonical from monitors):
- Common `detailField = z.enum(["concise", "detailed"]).default("concise")`
- All string IDs use `.min(1)`
- Numeric IDs use `z.number().int()`
- Limits use `z.number().int().min(1).max(100).default(N)`
- Export `TOOL_SCHEMAS` registry as const
- Export `type ToolName = keyof typeof TOOL_SCHEMAS`
- Export 12 inferred param types

| Schema | Params |
|--------|--------|
| `DashboardListInput` | `count: int(1-100).default(30)`, `start: int.min(0).default(0)`, `detail` |
| `DashboardDetailInput` | `dashboard_id: string.min(1)`, `detail` |
| `DashboardWidgetsInput` | `dashboard_id: string.min(1)`, `detail` |
| `DashboardListsInput` | `detail` |
| `DashboardListItemsInput` | `list_id: int`, `detail` |
| `DashboardListDetailInput` | `list_id: int`, `detail` |
| `DashboardSharedInput` | `token: string.min(1)`, `detail` |
| `DashboardSharedInvitesInput` | `token: string.min(1)`, `page_size: int(1-100).default(20)`, `page_number: int.min(0).default(0)`, `detail` |
| `DashboardEmbedsInput` | `detail` |
| `DashboardEmbedDetailInput` | `embed_id: string.min(1)`, `detail` |
| `DashboardTemplateVarsInput` | `dashboard_id: string.min(1)`, `detail` |
| `DashboardDeletedInput` | `count: int(1-100).default(30)`, `start: int.min(0).default(0)`, `detail` |

### TOOL_SCHEMAS Registry

```typescript
export const TOOL_SCHEMAS = {
  dashboard_list: DashboardListInput,
  dashboard_detail: DashboardDetailInput,
  dashboard_widgets: DashboardWidgetsInput,
  dashboard_lists: DashboardListsInput,
  dashboard_list_items: DashboardListItemsInput,
  dashboard_list_detail: DashboardListDetailInput,
  dashboard_shared: DashboardSharedInput,
  dashboard_shared_invites: DashboardSharedInvitesInput,
  dashboard_embeds: DashboardEmbedsInput,
  dashboard_embed_detail: DashboardEmbedDetailInput,
  dashboard_template_vars: DashboardTemplateVarsInput,
  dashboard_deleted: DashboardDeletedInput,
} as const;

export type ToolName = keyof typeof TOOL_SCHEMAS;
```

**Name disambiguation**: `dashboard_list` (tool: paginated list of all dashboards) vs
`dashboard_lists` (tool: list of dashboard list objects). The `s` suffix distinguishes
the collection-of-lists from the list-of-dashboards. This mirrors Datadog's own naming:
`GET /v1/dashboard` (dashboards) vs `GET /v1/dashboard/lists/manual` (lists).

**NOTE**: `DashboardListInput` has NO `query` parameter — the Datadog `GET /v1/dashboard`
API has no server-side text search. The tool returns paginated results ordered by API default.
Client-side filtering is NOT implemented (risk of large payloads for big orgs).

### T2.2 — Descriptions (12 tools, each >= 400 chars)

**File**: `packages/dashboards/src/tools/descriptions.ts`

**Pattern**:
- Record<ToolName, string>
- Each description: purpose + filters/options + output format + columns + use case + tier label
- FREE tools: "FREE tier — no subscription required."
- PRO tools: "PRO tier required."
- SAFETY_ANNOTATIONS exported (readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true)
- Embed tools: add note about legacy API status

**INV-S008**: No causal/conclusion language. Verify against CONCLUSION_FILTER_WORDS constant.
**G7 gate**: All 12 >= 400 characters. Verify with `description.length` check.

### T2.3 — Helpers

**File**: `packages/dashboards/src/tools/helpers.ts`

```typescript
export function formatTimestamp(ts: string | number): string { ... }
export function truncate(text: string, maxLen: number): string { ... }
```

Same as monitors helpers (copy). No domain-specific constants needed.

**GATE G2**: All 12 schemas parse, all descriptions >= 400 chars, helpers compile.

---

## PHASE 3: Handlers (12 tools)

### Handler Classification

| # | Handler | Format | noDataError | Truncation | API Method | Response Key |
|---|---------|--------|-------------|------------|------------|-------------|
| 1 | `dashboardList` | CSV | THROW | getMaxResults | `listDashboards({ count, start })` | `raw.dashboards` |
| 2 | `dashboardDetail` | YAML | THROW | N/A | `getDashboard(id)` | `raw` (v1 direct) |
| 3 | `dashboardWidgets` | CSV | THROW if no dashboard; 0 widgets valid | getMaxResults | `getDashboard(id)` | `raw.widgets` |
| 4 | `dashboardLists` | CSV | 0 valid | getMaxResults | `listDashboardLists()` | `raw.dashboard_lists` |
| 5 | `dashboardListItems` | CSV | 0 valid | getMaxResults | `getDashboardListItems(id)` | `raw.dashboards` |
| 6 | `dashboardListDetail` | YAML | THROW | N/A | `getDashboardList(id)` | `raw` (v1 direct) |
| 7 | `dashboardShared` | YAML | THROW | N/A | `getSharedDashboard(token)` | `raw` (v1 direct) |
| 8 | `dashboardSharedInvites` | CSV | 0 valid | getMaxResults | `getSharedDashboardInvites(token, pageSize, pageNumber)` | `raw.data` |
| 9 | `dashboardEmbeds` | CSV | 0 valid | getMaxResults | `listEmbeds()` | `raw.embedded_graphs` |
| 10 | `dashboardEmbedDetail` | YAML | THROW | N/A | `getEmbed(id)` | `raw` (v1 direct) |
| 11 | `dashboardTemplateVars` | CSV | THROW if no dashboard; 0 vars valid | getMaxResults | `getDashboard(id)` | `raw.template_variables` |
| 12 | `dashboardDeleted` | CSV | 0 valid | getMaxResults | `listDashboards({ filterDeleted: true, count, start })` | `raw.dashboards` |

### CSV Columns per handler

| Handler | Columns | Field Mapping Notes |
|---------|---------|---------------------|
| `dashboardList` | `id, title, layout_type, author, created_at, modified_at` | `author` → `item.author_handle` (flat string, not nested object) |
| `dashboardWidgets` | `widget_id, type, title, query` | Flatten widget tree: group widgets expand children (max depth 3). Multi-query widgets join with ` \| `. Non-query widgets (note, image) → empty query. |
| `dashboardLists` | `id, name, dashboard_count, author, created, modified` | `author` → `item.author.handle` or `item.author.name` |
| `dashboardListItems` | `id, title, type, author, is_shared, is_favorite, modified` | `author` → `item.author.handle`. `type` = custom_timeboard/custom_screenboard/etc. |
| `dashboardSharedInvites` | `email, access_type, created_at` | Response: `{ data: [{ type, id, attributes: { email, access_type, created_at } }] }`. Extract from `attributes` with `??` fallbacks. |
| `dashboardEmbeds` | `embed_id, graph_title, dash_name, revoked` | `revoked` as string "true"/"false" |
| `dashboardTemplateVars` | `name, default, prefix, type` | `default` → `var.default ?? ""` |
| `dashboardDeleted` | `id, title, author, created_at, modified_at` | Same mapping as dashboardList |

### YAML structure per handler

| Handler | Top-level keys |
|---------|----------------|
| `dashboardDetail` | `id, title, description, layout_type, url, author_handle, created_at, modified_at, tags, notify_list, restricted_roles, widget_count, template_variable_count` |
| `dashboardListDetail` | `id, name, type, dashboard_count, author, created, modified, is_favorite` |
| `dashboardShared` | `id, dashboard_id, public_url, share_type, status, author, created_at, updated_at, global_time` |
| `dashboardEmbedDetail` | `embed_id, graph_title, html, dash_name, dash_url, revoked, template_variables` |

### Hint patterns (factual only — INV-S008)

| Handler | Hints |
|---------|-------|
| `dashboardList` | "Found N dashboards" / "Showing N of M dashboards", "Layout: X ordered, Y free" |
| `dashboardDetail` | "Dashboard layout: ordered", "N widgets configured", "N template variables defined" |
| `dashboardWidgets` | "N widgets in dashboard" / "Showing N of M widgets", "Widget types: X timeseries, Y query_value, ..." |
| `dashboardLists` | "N dashboard lists configured" |
| `dashboardListItems` | "N dashboards in list" / "Showing N of M dashboards in list", "N shared" |
| `dashboardListDetail` | "List contains N dashboards" |
| `dashboardShared` | "Sharing status: active" |
| `dashboardSharedInvites` | "N invitations for shared dashboard" |
| `dashboardEmbeds` | "N embeddable graphs" |
| `dashboardEmbedDetail` | "Embed status: active/revoked" |
| `dashboardTemplateVars` | "N template variables defined" / "Showing N of M template variables" |
| `dashboardDeleted` | "N deleted dashboards" |

### Widget flattening strategy (dashboardWidgets)

```
Input: widgets[] (may contain nested group widgets)
Strategy:
  - Walk widget tree, max depth 3
  - For each leaf widget, extract: widget_id, definition.type, definition.title, query
  - For "group" type: recurse into definition.widgets[], prepend parent title as prefix
  - For widgets with no query (note, free_text, image, iframe): query = ""
  - For widgets with multiple queries: join with " | "
  - widget_id = path-based ID for nested widgets:
    - Top-level: String(widget.id ?? index)        → e.g. "0", "1", "abc123"
    - Nested:    `${parentId}.${childIndex}`         → e.g. "1.0", "1.1", "abc123.2"
    - This ensures unique IDs even when nested widgets lack their own id field
  - At max depth (depth=3): emit remaining group widgets as a single row with
    type="group (nested)", title=group title, query="" (do NOT recurse further)

Query extraction paths (by widget type):
  - timeseries, query_value, toplist, change, heatmap, distribution:
    → definition.requests[0].q
  - log_stream: → definition.query
  - slo: → definition.slo_id (use as query stand-in)
  - alert_graph, alert_value: → definition.alert_id
  - note, free_text, image, iframe, group (at max depth): → ""
```

### Handler Export Names (for server.ts imports)

| Tool Name | File | Export |
|-----------|------|--------|
| `dashboard_list` | `dashboardList.ts` | `dashboardListHandler` |
| `dashboard_detail` | `dashboardDetail.ts` | `dashboardDetailHandler` |
| `dashboard_widgets` | `dashboardWidgets.ts` | `dashboardWidgetsHandler` |
| `dashboard_lists` | `dashboardLists.ts` | `dashboardListsHandler` |
| `dashboard_list_items` | `dashboardListItems.ts` | `dashboardListItemsHandler` |
| `dashboard_list_detail` | `dashboardListDetail.ts` | `dashboardListDetailHandler` |
| `dashboard_shared` | `dashboardShared.ts` | `dashboardSharedHandler` |
| `dashboard_shared_invites` | `dashboardSharedInvites.ts` | `dashboardSharedInvitesHandler` |
| `dashboard_embeds` | `dashboardEmbeds.ts` | `dashboardEmbedsHandler` |
| `dashboard_embed_detail` | `dashboardEmbedDetail.ts` | `dashboardEmbedDetailHandler` |
| `dashboard_template_vars` | `dashboardTemplateVars.ts` | `dashboardTemplateVarsHandler` |
| `dashboard_deleted` | `dashboardDeleted.ts` | `dashboardDeletedHandler` |

### YAML handler sentinel fields

YAML detail handlers MUST check for a sentinel field to verify the API returned valid data:

| Handler | Sentinel | noDataError trigger |
|---------|----------|---------------------|
| `dashboardDetail` | `raw.id` | `!raw.id` → throw |
| `dashboardListDetail` | `raw.id` | `!raw.id` → throw |
| `dashboardShared` | `raw.public_url ?? raw.token` | neither present → throw |
| `dashboardEmbedDetail` | `raw.embed_id` | `!raw.embed_id` → throw |

**Note on API 404**: When the Datadog API returns 404 (e.g., dashboard not found), the
DatadogClient propagates this as an error. The handler's sentinel check catches cases where
the API returns 200 but with empty/malformed data. Both paths result in user-facing error.

### CSV derived handler sentinel fields

Derived CSV handlers also check the parent object before extracting sub-items:

| Handler | Parent API | Sentinel | noDataError trigger | Sub-items (0 valid) |
|---------|-----------|----------|---------------------|---------------------|
| `dashboardWidgets` | `getDashboard(id)` | `raw.id` | `!raw.id` → throw noDataError("dashboard …", "current") | `raw.widgets ?? []` |
| `dashboardTemplateVars` | `getDashboard(id)` | `raw.id` | `!raw.id` → throw noDataError("dashboard …", "current") | `raw.template_variables ?? []` |

Pattern: check sentinel FIRST (throw if parent not found), THEN extract sub-items (empty array is valid state).

### Canonical handler pattern (MUST follow exactly)

```typescript
export const xHandler: ToolHandler = async (rawParams, ctx) => {
  const params = rawParams as unknown as XParams;
  const detail = params.detail as DetailLevel;

  // 1. Call API
  const raw = (await ctx.datadog.someMethod(...)) as { responseKey?: Type[] };

  // 2. Extract data using CORRECT RESPONSE KEY (not always "data")
  const items = raw.responseKey ?? [];

  // 3. noDataError (if applicable)
  if (items.length === 0) throw noDataError("entity", "current");

  // 4. Build rows (CSV) or yamlData (YAML)
  const rows: XRow[] = items.map((item) => ({ ... }));

  // 5. Truncate (CSV only)
  const maxResults = getMaxResults(detail);
  const shownRows = rows.slice(0, maxResults);

  // 6. Format output
  const csv = formatCSV(headers, shownRows as unknown as Record<string, string>[]);

  // 7. Build hints (factual only — INV-S008)
  const hints: string[] = [];
  hints.push(rows.length > shownRows.length
    ? `Showing ${shownRows.length} of ${rows.length} items`
    : `Found ${rows.length} items`);

  // 8. Assemble output
  const header = `# tool_name response (${detail} mode)\n\n## Section Title\n\n`;
  const hintsSection = `\n\n## Hints\n${hints.map((h) => `- ${h}`).join("\n")}`;
  const fullContent = header + csv + hintsSection;

  // 9. Token budget enforcement
  const budget = getTokenBudget(detail);
  const { content, pagination } = enforceTokenBudget(fullContent, budget, rows.length, shownRows.length, 0);

  // 10. Return
  return { content, hints, pagination };
};
```

### Execution order

All 12 handlers can be built in parallel after T2.* completes (no inter-handler deps).
Batching is for prioritization only:

**Batch A** (3 FREE tools — highest value):
- T3.1: `dashboardList.ts`
- T3.2: `dashboardDetail.ts`
- T3.3: `dashboardWidgets.ts` (most complex — widget tree flattening)

**Batch B** (5 PRO tools — dashboard lists + shared):
- T3.4: `dashboardLists.ts`
- T3.5: `dashboardListItems.ts`
- T3.6: `dashboardListDetail.ts`
- T3.7: `dashboardShared.ts`
- T3.8: `dashboardSharedInvites.ts`

**Batch C** (4 PRO tools — embeds + derived):
- T3.9: `dashboardEmbeds.ts`
- T3.10: `dashboardEmbedDetail.ts`
- T3.11: `dashboardTemplateVars.ts`
- T3.12: `dashboardDeleted.ts`

**GATE G3**: All 12 handlers compile. `tsc --noEmit` passes.

---

## PHASE 4: Server + Registration

### T4.1 — server.ts

**File**: `packages/dashboards/src/server.ts`

Clone monitors server.ts exactly. Changes:
- Server name: `"hugr-datadog-dashboards"`
- Import 12 handler functions
- Import schemas and descriptions
- Register 3 FREE + 9 PRO tools
- Tool names match TOOL_SCHEMAS keys exactly

**GATE G4**: Server compiles. 12 tools registered.

---

## PHASE 5: Tests

### T5.1 — testHelpers.ts

**File**: `packages/dashboards/test/tools/testHelpers.ts`

Mock all 9 DatadogClient dashboard methods with correct default response shapes:
```typescript
listDashboards: vi.fn().mockResolvedValue({ dashboards: [] }),
getDashboard: vi.fn().mockResolvedValue({}),
getSharedDashboard: vi.fn().mockResolvedValue({}),
getSharedDashboardInvites: vi.fn().mockResolvedValue({ data: [] }),
listDashboardLists: vi.fn().mockResolvedValue({ dashboard_lists: [] }),
getDashboardList: vi.fn().mockResolvedValue({}),
getDashboardListItems: vi.fn().mockResolvedValue({ dashboards: [] }),
listEmbeds: vi.fn().mockResolvedValue({ embedded_graphs: [] }),
getEmbed: vi.fn().mockResolvedValue({}),
```

### T5.2 — 12 test files

**Test checklist per handler type:**

**CSV search tools** (dashboard_list): 4 tests
- [x] Happy path: returns CSV with correct headers and data
- [x] noDataError: throws on empty results
- [x] Truncation: 15+ items → "Showing 10 of 15 ..."
- [x] Hint: layout breakdown

**YAML detail tools** (dashboard_detail, dashboard_list_detail, dashboard_shared, dashboard_embed_detail): 3 tests each
- [x] Happy path: returns YAML with expected fields
- [x] noDataError: throws when not found
- [x] Specific hint (widget count, status, etc.)

**CSV listing tools - 0 valid** (dashboard_lists, dashboard_list_items, dashboard_shared_invites, dashboard_embeds, dashboard_deleted): 3 tests each
- [x] Happy path: returns CSV with correct headers and data
- [x] Empty is valid: returns "0 items" hint, does NOT throw
- [x] Truncation: 15+ items → "Showing 10 of 15 ..."

**CSV derived tools** (dashboard_widgets, dashboard_template_vars): 4+ tests each
- [x] Happy path: returns CSV with extracted data
- [x] noDataError: throws when DASHBOARD not found (sentinel: `raw.id`)
- [x] Empty sub-items valid: dashboard exists but 0 widgets/vars → "0 ..." hint
- [x] Truncation: 15+ items → "Showing 10 of 15 ..."
- [x] (dashboardWidgets only) Nested group widgets: flattens with path-based IDs, respects max depth 3

### Test count estimate

| File | Tests |
|------|-------|
| dashboardList.test.ts | 4 |
| dashboardDetail.test.ts | 3 |
| dashboardWidgets.test.ts | 5 |
| dashboardLists.test.ts | 3 |
| dashboardListItems.test.ts | 3 |
| dashboardListDetail.test.ts | 3 |
| dashboardShared.test.ts | 3 |
| dashboardSharedInvites.test.ts | 3 |
| dashboardEmbeds.test.ts | 3 |
| dashboardEmbedDetail.test.ts | 3 |
| dashboardTemplateVars.test.ts | 4 |
| dashboardDeleted.test.ts | 3 |
| **Total** | **~40** |

**GATE G5**: All tests pass. `npx vitest run --config packages/dashboards/vitest.config.ts` → ~40 tests, 0 failures.

---

## PHASE 6: QA Audit (8 cycles)

### QA Checklist (applied each cycle)

**C1 — Handler Pattern Consistency**
- [ ] Every CSV handler: `getMaxResults(detail)` + `rows.slice(0, maxResults)` + truncation hint
- [ ] Every handler: `params.detail as DetailLevel` (no double-default)
- [ ] Content assembly: `const header + const hintsSection + const fullContent`
- [ ] Token budget: correct args for CSV vs YAML
- [ ] Every handler returns `{ content, hints, pagination }`

**C2 — noDataError Policy**
- [ ] THROW: dashboard_list, dashboard_detail, dashboard_list_detail, dashboard_shared, dashboard_embed_detail
- [ ] THROW for dashboard, 0 sub-items valid: dashboard_widgets, dashboard_template_vars
- [ ] 0 valid: dashboard_lists, dashboard_list_items, dashboard_shared_invites, dashboard_embeds, dashboard_deleted

**C3 — NaN Safety**
- [ ] Any numeric sort comparators: `|| 0` wrapping
- [ ] Any numeric subtraction: guarded against NaN

**C4 — INV-S008 (No causal language)**
- [ ] No words from CONCLUSION_FILTER_WORDS constant in hints or descriptions
- [ ] Full list: caused, caused by, because, root cause, fault, blame, likely, suggests, probably, may indicate, appears to be, seems like

**C5 — INV-S001 (Read-only)**
- [ ] No POST/PUT/DELETE/PATCH in handler code or hint text
- [ ] All API calls are GET

**C6 — Schema Consistency**
- [ ] 12 schemas in schemas/index.ts
- [ ] 12 entries in TOOL_SCHEMAS
- [ ] 12 exported param types
- [ ] Names match server.ts registrations

**C7 — Test Coverage**
- [ ] Every handler >= 3 tests
- [ ] Every CSV handler has truncation test
- [ ] Every noDataError handler has test
- [ ] Every 0-valid handler has empty test

**C8 — Description Quality**
- [ ] 12 descriptions, each >= 400 chars
- [ ] No INV-S008 violations
- [ ] Tier labels present (FREE/PRO)
- [ ] SAFETY_ANNOTATIONS exported

**C9 — Server Registration**
- [ ] 12 tools registered (3 FREE + 9 PRO)
- [ ] Tool names match TOOL_SCHEMAS keys
- [ ] `annotations: SAFETY_ANNOTATIONS`

**C10 — Operator Precedence**
- [ ] No unparenthesized `??` mixed with `||`

**C11 — Import Consistency**
- [ ] All imports resolve
- [ ] Type imports use `import type`

**C12 — Hint Wording Consistency**
- [ ] Truncation: "Showing X of Y [noun]"
- [ ] Non-truncated search: "Found X [noun]"
- [ ] Non-truncated listing: "X [noun] [qualifier]"

**C13 — Edge Cases (deep)**
- [ ] Optional nested properties guarded with `??`
- [ ] Strings that could contain commas/quotes go through `truncate()` or `formatCSV` handles it
- [ ] No `!` non-null assertions without type-system guarantee
- [ ] All client method path parameters use `encodeURIComponent`

**C14 — Code Quality**
- [ ] No TODO/FIXME/HACK comments
- [ ] No console.log/console.error
- [ ] No hardcoded secrets
- [ ] No `any` types
- [ ] No `@ts-ignore`

**C15 — Response Key Mapping**
- [ ] Every handler extracts data using the CORRECT API response wrapper key
- [ ] Cross-reference: dashboardList→`raw.dashboards`, dashboardLists→`raw.dashboard_lists`, dashboardEmbeds→`raw.embedded_graphs`, etc.
- [ ] YAML handlers that receive direct objects (not wrapped) handle correctly

---

## Dependency Graph

```
T0.1 (types) + T0.2 (constants + FREE_TOOLS) — ATOMIC edit
  → T0.3 (client methods)
    → T0.4 (verify ALL existing tests)
      → T1.* (scaffold — all parallel)
        → T2.* (schemas, descriptions, helpers — all parallel)
          → T3.* (all 12 handlers — all parallel, batched for prioritization only)
            → T4.1 (server.ts)
              → T5.1 (testHelpers)
                → T5.2 (12 test files — all parallel)
                  → QA cycles 1-8
```

**Critical path**: T0 → T1 → T2 → T3 → T4 → T5 → QA

---

## Risk Register

| # | Risk | Impact | Mitigation |
|---|------|--------|------------|
| R1 | Shared type change breaks existing packages | HIGH | Run ALL package tests after T0.4, not just shared |
| R2 | Dashboard API response shapes differ from docs | MED | Build flexible types with `??` fallbacks on every field |
| R3 | Embed API deprecated or unavailable | LOW | Mock in tests; add legacy note in descriptions; tools are PRO-only |
| R4 | Widget tree has nested group widgets | MED | Flatten recursively, max depth 3. Multi-query: join with ` \| `. Non-query widgets: empty string. |
| R5 | Template variables shape varies (v1 vs v2) | LOW | Handle both shapes with `??` fallback chain |
| R6 | `GET /v1/dashboard` returns ALL dashboards, no server-side search | MED | No `query` param in schema. Pagination via `count`+`start`. Document limitation. Max count=100. |
| R7 | `filter[shared]` and `filter[deleted]` are mutually exclusive | HIGH | Options object pattern in client. Only set the param when explicitly passed. |

---

## Verification (end-to-end)

1. `tsc --noEmit` in packages/dashboards → compiles
2. `npx vitest run --config packages/dashboards/vitest.config.ts` → all ~39 tests pass
3. Run ALL existing package tests → 0 regressions
4. `grep -r 'POST\|PUT\|DELETE' packages/dashboards/src/tools/` → 0 matches (INV-S001)
5. All 12 descriptions >= 400 chars (G7)
6. No CONCLUSION_FILTER_WORDS in hints or descriptions (INV-S008)
7. 8 QA cycles complete with 0 outstanding findings

# Handler Smoke Test Guide

## What you're doing
Writing 1 smoke test per handler. The test mocks the global fetch, calls the handler, and verifies it returns valid {content, hints}.

## Test file location
Each tool gets a test file at: `packages/cloudflare/src/tools/tl_<id>/handler.test.ts`

## Template

```typescript
import { describe, it, expect, vi, afterEach } from "vitest";
import { <handlerName> } from "./handler.js";
import { CloudflareClient } from "../../cloudflare/client.js";
import type { ToolContext } from "../../server.js";

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

// Mock that returns valid Cloudflare envelope for ANY endpoint
function mockCfApi() {
  return vi.fn(async (url: string) => {
    return new Response(JSON.stringify({
      success: true,
      errors: [],
      messages: [],
      result: [],  // empty array is safe for list endpoints
      result_info: { page: 1, per_page: 20, count: 0, total_count: 0 },
    }), { status: 200, headers: { "Content-Type": "application/json" } });
  });
}

function makeCtx(): ToolContext {
  return { cloudflare: new CloudflareClient({ apiToken: "test-token-long-enough-for-validation-check" }) };
}

describe("<toolId>", () => {
  it("returns valid ToolResult with empty API data", async () => {
    globalThis.fetch = mockCfApi();
    const result = await <handlerName>(
      { <required_params_with_dummy_values> },
      makeCtx(),
    );
    expect(typeof result.content).toBe("string");
    expect(result.content.length).toBeGreaterThan(0);
    expect(Array.isArray(result.hints)).toBe(true);
  });
});
```

## How to find required params
Read the tool's schema.ts. Fields WITHOUT `.optional()` are required. Use dummy values:
- string → "test-id" or "example.com"
- number → 1 or 50
- boolean → false
- array → []
- enum → first value

## Important notes
1. The mock returns `result: []` (empty array). Most handlers handle this gracefully with "no data" messages or empty tables.
2. If a handler throws `noDataError` on empty results, that's OK — wrap the call in try/catch and verify the error is a ToolExecutionError.
3. Some handlers need `result: {}` (object) instead of `[]` (array) for certain endpoints. If the test fails with a type error, adjust the mock to return different shapes per endpoint URL.
4. The handler signature is `(rawParams, ctx)` — params first, context second.
5. Import `ToolExecutionError` from `../../formatter/errors.js` if you need to catch expected errors.

## Quality
- Each test file must compile with tsc
- Each test must pass with vitest
- No `as any` in test code

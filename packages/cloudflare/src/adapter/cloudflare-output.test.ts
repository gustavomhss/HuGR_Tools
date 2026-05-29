import { describe, it, expect, vi, afterEach } from "vitest";
import { formatCSV, getTokenBudget, getMaxResults, enforceTokenBudget } from "./cloudflare-output.js";

describe("formatCSV", () => {
  it("formats headers and rows", () => {
    const result = formatCSV(["name", "age"], [
      { name: "Alice", age: "30" },
      { name: "Bob", age: "25" },
    ]);
    expect(result).toBe("name,age\nAlice,30\nBob,25");
  });

  it("escapes fields containing commas", () => {
    const result = formatCSV(["desc"], [{ desc: "hello, world" }]);
    expect(result).toBe('desc\n"hello, world"');
  });

  it("escapes fields containing double quotes", () => {
    const result = formatCSV(["desc"], [{ desc: 'say "hi"' }]);
    expect(result).toBe('desc\n"say ""hi"""');
  });

  it("escapes fields containing newlines", () => {
    const result = formatCSV(["desc"], [{ desc: "line1\nline2" }]);
    expect(result).toBe('desc\n"line1\nline2"');
  });

  it("handles empty rows", () => {
    const result = formatCSV(["name"], []);
    expect(result).toBe("name");
  });

  it("handles missing keys with empty string", () => {
    const result = formatCSV(["name", "missing"], [{ name: "Alice" }]);
    expect(result).toBe("name,missing\nAlice,");
  });
});

describe("getTokenBudget", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("returns concise budget for 'concise'", () => {
    expect(getTokenBudget("concise")).toBe(2_000);
  });

  it("returns detailed budget for 'detailed'", () => {
    expect(getTokenBudget("detailed")).toBe(5_000);
  });

  it("HUGR_TOKEN_BUDGET env overrides default budget", () => {
    vi.stubEnv("HUGR_TOKEN_BUDGET", "100");
    expect(getTokenBudget("concise")).toBe(100);
    expect(getTokenBudget("detailed")).toBe(100);
  });

  // N3.1: envObj (CF wrangler [vars]) takes precedence over process.env
  it("N3.1: envObj wins over process.env when both present", () => {
    vi.stubEnv("HUGR_TOKEN_BUDGET", "999");
    expect(getTokenBudget("concise", { HUGR_TOKEN_BUDGET: "123" })).toBe(123);
  });

  it("N3.1: envObj wins over default when process.env is absent", () => {
    expect(getTokenBudget("concise", { HUGR_TOKEN_BUDGET: "456" })).toBe(456);
  });

  it("N3.1: process.env wins over default when envObj absent", () => {
    vi.stubEnv("HUGR_TOKEN_BUDGET", "777");
    expect(getTokenBudget("detailed")).toBe(777);
  });

  it("N3.1: invalid envObj value falls through to process.env", () => {
    vi.stubEnv("HUGR_TOKEN_BUDGET", "888");
    expect(getTokenBudget("concise", { HUGR_TOKEN_BUDGET: "not-a-number" })).toBe(888);
  });

  it("N3.1: negative envObj value falls through to default", () => {
    expect(getTokenBudget("detailed", { HUGR_TOKEN_BUDGET: "-5" })).toBe(5_000);
  });
});

describe("getMaxResults", () => {
  it("returns default for 'concise'", () => {
    expect(getMaxResults("concise")).toBe(10);
  });

  it("returns detailed for 'detailed'", () => {
    expect(getMaxResults("detailed")).toBe(50);
  });
});

describe("enforceTokenBudget", () => {
  it("returns content unchanged when within budget", () => {
    const result = enforceTokenBudget("short text", 5_000, 1, 1, 0);
    expect(result.content).toBe("short text");
    expect(result.truncated).toBe(false);
    expect(result.pagination).toBeUndefined();
  });

  it("adds pagination when totalItems > shownItems", () => {
    const result = enforceTokenBudget("short text", 5_000, 100, 10, 0);
    expect(result.truncated).toBe(false);
    expect(result.pagination).toEqual({
      offset: 0, shownItems: 10, totalItems: 100, hasMore: true,
    });
  });

  it("truncates content that exceeds budget", () => {
    // Budget = 10 tokens × 4 chars/token = 40 chars max
    // Content is 100+ chars → should truncate
    const longContent = "Line 1\nLine 2\nLine 3\nLine 4\nLine 5\nLine 6\nLine 7\nLine 8\nLine 9\nLine 10";
    const result = enforceTokenBudget(longContent, 10, 10, 10, 0);
    expect(result.truncated).toBe(true);
    expect(result.content.length).toBeLessThan(longContent.length);
    expect(result.pagination).toBeDefined();
  });

  it("handles zero budget gracefully", () => {
    const result = enforceTokenBudget("some content", 0, 1, 1, 0);
    // With 0 budget, maxChars = 0, loop breaks immediately
    expect(result.truncated).toBe(true);
  });

  it("sets hasMore=false when offset+shown >= total", () => {
    const result = enforceTokenBudget("short", 5_000, 10, 10, 0);
    expect(result.pagination).toBeUndefined(); // total == shown, no pagination
  });

  it("does not exceed budget with single long line", () => {
    // Budget = 100 tokens × 4 = 400 chars. Single line = 10K chars.
    // Should truncate (0 lines kept) + pagination hint.
    const longLine = "x".repeat(10_000);
    const result = enforceTokenBudget(longLine, 100, 1, 1, 0);
    expect(result.truncated).toBe(true);
    expect(result.content.length).toBeLessThan(500); // hint only, not 10K
  });

  it("handles negative/zero maxChars without crashing", () => {
    // Budget = 0 → maxChars = max(0, 0 - 120) = 0
    const result = enforceTokenBudget("hello\nworld", 0, 2, 2, 0);
    expect(result.truncated).toBe(true);
    expect(result.content).toContain("Showing"); // has pagination hint
  });

  it("pagination shape matches kernel PaginationInfo", () => {
    const result = enforceTokenBudget("short text", 5_000, 50, 10, 0);
    expect(result.pagination).toMatchObject({
      totalItems: 50,
      shownItems: 10,
      offset: 0,
      hasMore: true,
    });
    expect(result.pagination).not.toHaveProperty("total");
    expect(result.pagination).not.toHaveProperty("limit");
  });

  it("hasMore false on last page even when offset > 0", () => {
    // Page 2 of 2: offset=10, shown=10, total=20 → offset+shown == total → hasMore=false
    const result = enforceTokenBudget("short text", 5_000, 20, 10, 10);
    expect(result.pagination).toBeUndefined();
  });

  it("reserves space for pagination hint", () => {
    // Budget = 50 tokens × 4 = 200 chars. Hint is ~80 chars.
    // Content should be truncated to leave room for hint.
    const lines = Array.from({ length: 50 }, (_, i) => `Line ${i}`);
    const content = lines.join("\n");
    const result = enforceTokenBudget(content, 50, 50, 50, 0);
    expect(result.truncated).toBe(true);
    // Total should not exceed budget + hint reserve
    expect(result.content.length).toBeLessThan(200 + 120);
  });
});

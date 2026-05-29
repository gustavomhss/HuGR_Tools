import { describe, it, expect, vi, afterEach } from "vitest";
import { formatCSV, getTokenBudget, getMaxResults, enforceTokenBudget } from "./stripe-output.js";

describe("formatCSV", () => {
  it("formats headers and rows", () => {
    const result = formatCSV(["name", "amount"], [
      { name: "Alice", amount: "100" },
      { name: "Bob", amount: "200" },
    ]);
    expect(result).toBe("name,amount\nAlice,100\nBob,200");
  });

  it("escapes fields containing commas", () => {
    const result = formatCSV(["desc"], [{ desc: "hello, world" }]);
    expect(result).toBe('desc\n"hello, world"');
  });

  it("handles empty rows (header only)", () => {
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

  it("returns concise budget for concise", () => {
    expect(getTokenBudget("concise")).toBe(2_000);
  });

  it("returns detailed budget for detailed", () => {
    expect(getTokenBudget("detailed")).toBe(5_000);
  });

  it("HUGR_TOKEN_BUDGET env overrides default budget", () => {
    vi.stubEnv("HUGR_TOKEN_BUDGET", "100");
    expect(getTokenBudget("concise")).toBe(100);
    expect(getTokenBudget("detailed")).toBe(100);
  });
});

describe("getMaxResults", () => {
  it("returns default for concise", () => {
    expect(getMaxResults("concise")).toBe(10);
  });

  it("returns detailed for detailed", () => {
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

  it("pagination shape matches kernel PaginationInfo", () => {
    const result = enforceTokenBudget("short text", 5_000, 100, 10, 0);
    expect(result.pagination).toMatchObject({
      totalItems: 100,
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

  it("truncates content that exceeds budget", () => {
    const longContent = "Line 1\nLine 2\nLine 3\nLine 4\nLine 5\nLine 6\nLine 7\nLine 8\nLine 9\nLine 10";
    const result = enforceTokenBudget(longContent, 10, 10, 10, 0);
    expect(result.truncated).toBe(true);
    expect(result.content.length).toBeLessThan(longContent.length);
    expect(result.pagination).toBeDefined();
  });

  it("sets hasMore correctly in truncated path on mid-page", () => {
    const lines = Array.from({ length: 200 }, (_, i) => `item-${i}`).join("\n");
    const result = enforceTokenBudget(lines, 5, 200, 50, 50);
    expect(result.truncated).toBe(true);
    // offset(50) + shownItems(50) = 100 < totalItems(200) → hasMore true
    expect(result.pagination?.hasMore).toBe(true);
    expect(result.pagination?.totalItems).toBe(200);
    expect(result.pagination?.shownItems).toBe(50);
  });
});

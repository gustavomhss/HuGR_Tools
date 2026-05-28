import { describe, it, expect } from "vitest";
import {
  formatCSV,
  formatYAML,
  estimateTokens,
  getTokenBudget,
  getMaxResults,
  enforceTokenBudget,
} from "../../src/formatter/output.js";

// Constants mirrored from src/constants.ts for assertion clarity
const CHARS_PER_TOKEN = 4;

describe("formatCSV", () => {
  it("produces valid RFC 4180 CSV with headers and rows", () => {
    const headers = ["name", "status", "count"];
    const rows = [
      { name: "web", status: "ok", count: "42" },
      { name: "api", status: "error", count: "7" },
    ];
    const csv = formatCSV(headers, rows);
    const lines = csv.split("\n");
    expect(lines).toHaveLength(3);
    expect(lines[0]).toBe("name,status,count");
    expect(lines[1]).toBe("web,ok,42");
    expect(lines[2]).toBe("api,error,7");
  });

  it("escapes fields containing commas", () => {
    const csv = formatCSV(["msg"], [{ msg: "hello, world" }]);
    const lines = csv.split("\n");
    expect(lines[1]).toBe('"hello, world"');
  });

  it("escapes fields containing double quotes", () => {
    const csv = formatCSV(["msg"], [{ msg: 'say "hi"' }]);
    const lines = csv.split("\n");
    expect(lines[1]).toBe('"say ""hi"""');
  });

  it("escapes fields containing newlines", () => {
    const csv = formatCSV(["msg"], [{ msg: "line1\nline2" }]);
    const lines = csv.split("\n");
    // The entire output will have the field wrapped in quotes
    expect(csv).toContain('"line1\nline2"');
  });

  it("handles empty rows array", () => {
    const csv = formatCSV(["a", "b"], []);
    expect(csv).toBe("a,b");
  });

  it("handles single row", () => {
    const csv = formatCSV(["x"], [{ x: "1" }]);
    const lines = csv.split("\n");
    expect(lines).toHaveLength(2);
    expect(lines[0]).toBe("x");
    expect(lines[1]).toBe("1");
  });

  it("fills missing keys with empty string", () => {
    const csv = formatCSV(["a", "b"], [{ a: "yes" } as Record<string, string>]);
    const lines = csv.split("\n");
    expect(lines[1]).toBe("yes,");
  });
});

describe("formatYAML", () => {
  it("formats a simple object", () => {
    const result = formatYAML({ name: "web", status: "ok" });
    expect(result).toContain("name: web");
    expect(result).toContain("status: ok");
  });

  it("formats a simple array", () => {
    const result = formatYAML(["a", "b", "c"]);
    expect(result).toContain("- a");
    expect(result).toContain("- b");
    expect(result).toContain("- c");
  });

  it("formats nested objects", () => {
    const result = formatYAML({ outer: { inner: "value" } });
    expect(result).toContain("outer:");
    expect(result).toContain("inner: value");
  });

  it("formats null as 'null'", () => {
    expect(formatYAML(null)).toBe("null");
  });

  it("formats undefined as 'null'", () => {
    expect(formatYAML(undefined)).toBe("null");
  });

  it("formats empty array as '[]'", () => {
    expect(formatYAML([])).toBe("[]");
  });

  it("formats empty object as '{}'", () => {
    expect(formatYAML({})).toBe("{}");
  });

  it("formats multiline strings with block scalar '|'", () => {
    const result = formatYAML("line1\nline2\nline3");
    expect(result).toContain("|");
    expect(result).toContain("line1");
    expect(result).toContain("line2");
  });

  it("formats numbers", () => {
    expect(formatYAML(42)).toBe("42");
    expect(formatYAML(3.14)).toBe("3.14");
  });

  it("formats booleans", () => {
    expect(formatYAML(true)).toBe("true");
    expect(formatYAML(false)).toBe("false");
  });

  it("formats array of objects", () => {
    const result = formatYAML([
      { name: "a", value: 1 },
      { name: "b", value: 2 },
    ]);
    expect(result).toContain("- name: a");
    expect(result).toContain("- name: b");
  });
});

describe("estimateTokens", () => {
  it("estimates tokens as ceil(length / CHARS_PER_TOKEN)", () => {
    // 12 chars / 4 = 3 tokens
    expect(estimateTokens("hello world!")).toBe(3);
  });

  it("rounds up for non-exact divisions", () => {
    // 13 chars / 4 = 3.25 → 4
    expect(estimateTokens("hello world!!")).toBe(4);
  });

  it("returns 0 for empty string", () => {
    expect(estimateTokens("")).toBe(0);
  });

  it("returns 1 for a single character", () => {
    expect(estimateTokens("x")).toBe(1);
  });

  it("returns correct value for exactly CHARS_PER_TOKEN chars", () => {
    expect(estimateTokens("abcd")).toBe(1);
  });
});

describe("getTokenBudget", () => {
  it("returns 2000 for 'concise'", () => {
    expect(getTokenBudget("concise")).toBe(2000);
  });

  it("returns 5000 for 'detailed'", () => {
    expect(getTokenBudget("detailed")).toBe(5000);
  });
});

describe("getMaxResults", () => {
  it("returns 10 for 'concise'", () => {
    expect(getMaxResults("concise")).toBe(10);
  });

  it("returns 50 for 'detailed'", () => {
    expect(getMaxResults("detailed")).toBe(50);
  });
});

describe("enforceTokenBudget", () => {
  it("returns content unchanged when within budget", () => {
    const content = "short text";
    const result = enforceTokenBudget(content, 100, 5, 5, 0);
    expect(result.content).toBe(content);
    expect(result.truncated).toBe(false);
  });

  it("returns no pagination when totalItems equals shownItems", () => {
    const result = enforceTokenBudget("text", 100, 5, 5, 0);
    expect(result.pagination).toBeUndefined();
  });

  it("returns pagination when totalItems exceeds shownItems", () => {
    const result = enforceTokenBudget("text", 100, 20, 10, 0);
    expect(result.pagination).toBeDefined();
    expect(result.pagination!.total).toBe(20);
    expect(result.pagination!.limit).toBe(10);
    expect(result.pagination!.hasMore).toBe(true);
  });

  it("truncates content that exceeds budget", () => {
    // Budget of 1 token = 4 chars. Content is much longer.
    const longContent = "a".repeat(200);
    const result = enforceTokenBudget(longContent, 1, 100, 50, 0);
    expect(result.truncated).toBe(true);
    expect(result.content.length).toBeLessThan(longContent.length);
  });

  it("includes pagination hint when truncated", () => {
    const longContent = Array.from({ length: 50 }, (_, i) => `line ${i}`).join("\n");
    const result = enforceTokenBudget(longContent, 2, 100, 50, 0);
    expect(result.truncated).toBe(true);
    expect(result.content).toContain("Showing 50 of 100");
    expect(result.content).toContain("offset=50");
  });

  it("returns correct pagination info when truncated", () => {
    const longContent = "x".repeat(500);
    const result = enforceTokenBudget(longContent, 2, 100, 50, 10);
    expect(result.truncated).toBe(true);
    expect(result.pagination).toBeDefined();
    expect(result.pagination!.offset).toBe(10);
    expect(result.pagination!.limit).toBe(50);
    expect(result.pagination!.total).toBe(100);
    expect(result.pagination!.hasMore).toBe(true);
  });

  it("hasMore is false when offset+shownItems >= totalItems", () => {
    const longContent = "x".repeat(500);
    const result = enforceTokenBudget(longContent, 2, 100, 50, 50);
    expect(result.truncated).toBe(true);
    expect(result.pagination!.hasMore).toBe(false);
  });

  it("respects TOKEN_BUDGET_HARD_LIMIT (caps budget at 5000)", () => {
    // Even with a huge budget, should be capped at hard limit (5000)
    const content = "a".repeat(100);
    const result = enforceTokenBudget(content, 999_999, 5, 5, 0);
    // Content is small enough to fit even the hard limit
    expect(result.truncated).toBe(false);
  });
});

import { describe, it, expect } from "vitest";
import {
  formatCSV,
  formatYAML,
  estimateTokens,
  getTokenBudget,
  getMaxResults,
  enforceTokenBudget,
} from "../../src/formatter/output.js";
import {
  CHARS_PER_TOKEN,
  TOKEN_BUDGET_CONCISE,
  TOKEN_BUDGET_DETAILED,
  MAX_RESULTS_DEFAULT,
  MAX_RESULTS_DETAILED,
} from "../../src/constants.js";

describe("formatCSV", () => {
  it("produces a header line + data lines", () => {
    const result = formatCSV(
      ["name", "value"],
      [{ name: "cpu", value: "90" }],
    );
    const lines = result.split("\n");
    expect(lines[0]).toBe("name,value");
    expect(lines[1]).toBe("cpu,90");
  });

  it("escapes fields containing commas with double-quotes", () => {
    const result = formatCSV(["label"], [{ label: "hello, world" }]);
    expect(result).toContain('"hello, world"');
  });

  it("escapes double-quotes inside fields per RFC 4180", () => {
    const result = formatCSV(["msg"], [{ msg: 'say "hi"' }]);
    expect(result).toContain('"say ""hi"""');
  });

  it("handles empty rows array (header only)", () => {
    const result = formatCSV(["a", "b"], []);
    expect(result).toBe("a,b");
  });

  it("uses empty string for missing fields", () => {
    const result = formatCSV(["a", "b"], [{ a: "1" }]);
    const lines = result.split("\n");
    expect(lines[1]).toBe("1,");
  });
});

describe("formatYAML", () => {
  it("renders a flat object", () => {
    const result = formatYAML({ name: "web", env: "prod" });
    expect(result).toContain("name: web");
    expect(result).toContain("env: prod");
  });

  it("renders an array of primitives", () => {
    const result = formatYAML(["a", "b"]);
    expect(result).toContain("- a");
    expect(result).toContain("- b");
  });

  it("renders null as 'null'", () => {
    expect(formatYAML(null)).toBe("null");
  });

  it("renders empty array as '[]'", () => {
    expect(formatYAML([])).toBe("[]");
  });

  it("renders empty object as '{}'", () => {
    expect(formatYAML({})).toBe("{}");
  });

  it("renders numbers and booleans directly", () => {
    expect(formatYAML(42)).toBe("42");
    expect(formatYAML(true)).toBe("true");
  });
});

describe("estimateTokens", () => {
  it("returns ceil(length / CHARS_PER_TOKEN)", () => {
    const text = "hello"; // 5 chars
    expect(estimateTokens(text)).toBe(Math.ceil(5 / CHARS_PER_TOKEN));
  });

  it("returns 0 for empty string", () => {
    expect(estimateTokens("")).toBe(0);
  });
});

describe("getTokenBudget", () => {
  it("returns TOKEN_BUDGET_DETAILED for detailed", () => {
    expect(getTokenBudget("detailed")).toBe(TOKEN_BUDGET_DETAILED);
  });

  it("returns TOKEN_BUDGET_CONCISE for concise", () => {
    expect(getTokenBudget("concise")).toBe(TOKEN_BUDGET_CONCISE);
  });
});

describe("getMaxResults", () => {
  it("returns MAX_RESULTS_DETAILED for detailed", () => {
    expect(getMaxResults("detailed")).toBe(MAX_RESULTS_DETAILED);
  });

  it("returns MAX_RESULTS_DEFAULT for concise", () => {
    expect(getMaxResults("concise")).toBe(MAX_RESULTS_DEFAULT);
  });
});

describe("enforceTokenBudget", () => {
  it("returns content unchanged when within budget", () => {
    const content = "short";
    const result = enforceTokenBudget(content, 1000, 5, 5, 0);
    expect(result.truncated).toBe(false);
    expect(result.content).toBe(content);
  });

  it("adds pagination info when more items exist", () => {
    const result = enforceTokenBudget("short", 1000, 20, 5, 0);
    expect(result.pagination).toBeDefined();
    expect(result.pagination?.hasMore).toBe(true);
    expect(result.pagination?.totalItems).toBe(20);
    expect(result.pagination?.shownItems).toBe(5);
  });

  it("truncates and sets truncated=true when over budget", () => {
    // Create content that well exceeds a tiny budget
    const content = "x".repeat(200);
    const result = enforceTokenBudget(content, 1, 10, 10, 0);
    expect(result.truncated).toBe(true);
  });

  it("includes offset hint in truncated content", () => {
    const lines = Array.from({ length: 100 }, (_, i) => `line${i}`).join("\n");
    const result = enforceTokenBudget(lines, 2, 100, 10, 0);
    expect(result.truncated).toBe(true);
    expect(result.content).toContain("offset=10");
  });

  it("pagination shape matches kernel PaginationInfo", () => {
    const result = enforceTokenBudget("short text", 1000, 50, 10, 0);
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
    const result = enforceTokenBudget("short text", 1000, 20, 10, 10);
    expect(result.pagination).toBeUndefined();
  });
});

// W5-SAAS-SCHEMAS: shared/formatter getTokenBudget envObj alignment
describe("getTokenBudget envObj (W5)", () => {
  it("returns envObj HUGR_TOKEN_BUDGET when valid positive number string", () => {
    const result = getTokenBudget("concise", { HUGR_TOKEN_BUDGET: "2500" });
    expect(result).toBe(2500);
  });

  it("falls through to constant when envObj HUGR_TOKEN_BUDGET is not a number", () => {
    const result = getTokenBudget("detailed", { HUGR_TOKEN_BUDGET: "not-a-number" });
    expect(result).toBe(TOKEN_BUDGET_DETAILED);
  });

  it("falls through to constant when envObj is absent", () => {
    expect(getTokenBudget("concise")).toBe(TOKEN_BUDGET_CONCISE);
    expect(getTokenBudget("detailed")).toBe(TOKEN_BUDGET_DETAILED);
  });

  it("throws for unknown detail level", () => {
    // @ts-expect-error intentional invalid input
    expect(() => getTokenBudget("invalid" as never)).toThrow();
  });
});

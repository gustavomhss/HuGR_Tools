import { describe, it, expect } from "vitest";
import {
  formatCSV,
  enforceTokenBudget,
  getTokenBudget,
  getMaxResults,
} from "../../src/formatter/output.js";

describe("formatCSV", () => {
  it("generates header + data rows", () => {
    const result = formatCSV([{ name: "Alice", age: "30" }, { name: "Bob", age: "25" }]);
    expect(result).toBe("name,age\nAlice,30\nBob,25");
  });

  it("escapes fields with commas", () => {
    const result = formatCSV([{ city: "New York, NY" }]);
    expect(result).toContain('"New York, NY"');
  });

  it("escapes fields with double quotes", () => {
    const result = formatCSV([{ val: 'say "hello"' }]);
    expect(result).toContain('"say ""hello"""');
  });

  it("returns empty string for empty array", () => {
    expect(formatCSV([])).toBe("");
  });

  it("handles non-string values", () => {
    const result = formatCSV([{ count: 42 as unknown as string, active: true as unknown as string }]);
    expect(result).toContain("42");
    expect(result).toContain("true");
  });

  it("formatCSV emits explicit headers when supplied", () => {
    const result = formatCSV(
      [{ name: "Alice", age: "30", ignored: "x" }],
      ["name", "age"],
    );
    expect(result).toBe("name,age\nAlice,30");
  });

  it("formatCSV projects rows onto supplied headers (omits unspecified keys)", () => {
    const result = formatCSV(
      [
        { a: "1", b: "2", c: "99" },
        { a: "3", b: "4", c: "88" },
      ],
      ["a", "b"],
    );
    // "c" column must not appear
    expect(result).toBe("a,b\n1,2\n3,4");
  });
});

describe("enforceTokenBudget", () => {
  it("returns unchanged text when within budget", () => {
    const short = "hello world";
    expect(enforceTokenBudget(short, 1000)).toBe(short);
  });

  it("truncates text that exceeds budget", () => {
    const long = "a ".repeat(5000); // ~10000 chars = 2500 tokens
    const result = enforceTokenBudget(long, 100);
    expect(result.length).toBeLessThan(long.length);
    expect(result).toContain("truncated");
  });

  it("truncation hint is appended", () => {
    const long = "word ".repeat(2000);
    const result = enforceTokenBudget(long, 50);
    expect(result).toContain("[output truncated");
  });
});

describe("getTokenBudget", () => {
  it("returns default when env is undefined", () => {
    expect(getTokenBudget()).toBeGreaterThan(0);
  });

  it("returns detailed budget for detailed level", () => {
    const detailed = getTokenBudget({ HUGR_DETAIL_LEVEL: "detailed" });
    const concise = getTokenBudget({ HUGR_DETAIL_LEVEL: "concise" });
    expect(detailed).toBeGreaterThan(concise);
  });

  it("reads numeric override from env", () => {
    expect(getTokenBudget({ HUGR_TOKEN_BUDGET: "3000" })).toBe(3000);
  });

  it("caps at hard limit", () => {
    expect(getTokenBudget({ HUGR_TOKEN_BUDGET: "99999" })).toBeLessThanOrEqual(5000);
  });
});

describe("getMaxResults", () => {
  it("returns default when env is undefined", () => {
    expect(getMaxResults()).toBeGreaterThan(0);
  });

  it("returns more results for detailed level", () => {
    const detailed = getMaxResults({ HUGR_DETAIL_LEVEL: "detailed" });
    const concise = getMaxResults({ HUGR_DETAIL_LEVEL: "concise" });
    expect(detailed).toBeGreaterThan(concise);
  });

  it("reads numeric override from env", () => {
    expect(getMaxResults({ HUGR_MAX_RESULTS: "25" })).toBe(25);
  });
});

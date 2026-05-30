import { describe, it, expect } from "vitest";
import { escapeQueryValue, escapeQueryFilter } from "../../src/datadog/queryEscape.js";

describe("escapeQueryValue", () => {
  it("returns empty quoted string for empty input", () => {
    expect(escapeQueryValue("")).toBe('""');
  });

  it("wraps a plain string in double quotes", () => {
    expect(escapeQueryValue("hello world")).toBe('"hello world"');
  });

  it("wraps a string containing a colon (prevents key:value operator interpretation)", () => {
    expect(escapeQueryValue("service:checkout")).toBe('"service:checkout"');
  });

  it("escapes embedded double quotes", () => {
    expect(escapeQueryValue('foo "bar" baz')).toBe('"foo \\"bar\\" baz"');
  });

  it("escapes backslashes before other escaping", () => {
    expect(escapeQueryValue('path\\to\\file')).toBe('"path\\\\to\\\\file"');
  });

  it("returns empty quoted string for non-string input (e.g. undefined cast)", () => {
    // TypeScript types prevent this at compile time but runtime safety check matters
    expect(escapeQueryValue(undefined as unknown as string)).toBe('""');
  });

  it("escapes DSL injection attempt with OR operator", () => {
    const result = escapeQueryValue("error OR debug");
    // The OR must not be a bare operator — it must be inside quotes
    expect(result).toBe('"error OR debug"');
    expect(result).not.toMatch(/^error OR debug$/);
  });

  it("escapes DSL injection attempt with wildcard", () => {
    const result = escapeQueryValue("*");
    expect(result).toBe('"*"');
  });
});

describe("escapeQueryFilter", () => {
  it("delegates to escapeQueryValue — plain string gets quoted", () => {
    expect(escapeQueryFilter("my filter")).toBe('"my filter"');
  });

  it("delegates to escapeQueryValue — injection attempt is contained", () => {
    expect(escapeQueryFilter("error OR debug:*")).toBe('"error OR debug:*"');
  });
});

import { describe, it, expect } from "vitest";
import { escapeQueryValue } from "../../src/tools/queryHelpers.js";

describe("escapeQueryValue", () => {
  it("passes through simple values unchanged", () => {
    expect(escapeQueryValue("production")).toBe("production");
    expect(escapeQueryValue("api-gateway")).toBe("api-gateway");
    expect(escapeQueryValue("myservice123")).toBe("myservice123");
  });

  it("wraps values with spaces in quotes", () => {
    expect(escapeQueryValue("my service")).toBe('"my service"');
  });

  it("wraps values with colons in quotes", () => {
    expect(escapeQueryValue("key:value")).toBe('"key:value"');
  });

  it("wraps values with parentheses in quotes", () => {
    expect(escapeQueryValue("(test)")).toBe('"(test)"');
  });

  it("wraps values with asterisks in quotes", () => {
    expect(escapeQueryValue("service*")).toBe('"service*"');
  });

  it("wraps values with brackets in quotes", () => {
    expect(escapeQueryValue("[error]")).toBe('"[error]"');
  });

  it("escapes internal quotes before wrapping", () => {
    const result = escapeQueryValue('say "hello"');
    expect(result).toBe('"say \\"hello\\""');
  });

  it("escapes backslashes before quotes", () => {
    const result = escapeQueryValue("path\\to\\file");
    expect(result).toBe('"path\\\\to\\\\file"');
  });

  it("handles empty string", () => {
    expect(escapeQueryValue("")).toBe("");
  });

  it("handles values with question marks", () => {
    expect(escapeQueryValue("what?")).toBe('"what?"');
  });

  it("handles values with braces", () => {
    expect(escapeQueryValue("{json}")).toBe('"{json}"');
  });
});

import { describe, it, expect } from "vitest";
import { ToolExecutionError, handleError } from "../../src/formatter/errors.js";
import type { ErrorCode } from "../../src/formatter/errors.js";

const ALL_CODES: ErrorCode[] = [
  "auth_missing", "auth_invalid", "auth_failed",
  "forbidden", "tier_restricted", "rate_limited",
  "no_data", "invalid_params", "provider_error", "internal",
];

describe("ToolExecutionError", () => {
  it("preserves code, message, hint", () => {
    const err = new ToolExecutionError("auth_missing", "no key", "add key");
    expect(err.code).toBe("auth_missing");
    expect(err.message).toBe("no key");
    expect(err.hint).toBe("add key");
    expect(err.name).toBe("ToolExecutionError");
  });

  it("is an instance of Error", () => {
    expect(new ToolExecutionError("internal", "err", "hint")).toBeInstanceOf(Error);
  });
});

describe("handleError", () => {
  it("returns ToolError from ToolExecutionError", () => {
    const err = new ToolExecutionError("tier_restricted", "need pro", "upgrade");
    const result = handleError(err);
    expect(result.error).toBe("tier_restricted");
    expect(result.message).toBe("need pro");
    expect(result.hint).toBe("upgrade");
  });

  it("all ErrorCode values round-trip through ToolExecutionError", () => {
    for (const code of ALL_CODES) {
      const err = new ToolExecutionError(code, `msg-${code}`, `hint-${code}`);
      const result = handleError(err);
      expect(result.error).toBe(code);
    }
  });

  it("classifies 429 error as rate_limited", () => {
    const result = handleError(new Error("HTTP 429 too many requests"));
    expect(result.error).toBe("rate_limited");
  });

  it("classifies 401 error as auth_failed", () => {
    const result = handleError(new Error("HTTP 401 unauthorized"));
    expect(result.error).toBe("auth_failed");
  });

  it("classifies 403 error as forbidden", () => {
    const result = handleError(new Error("HTTP 403 forbidden"));
    expect(result.error).toBe("forbidden");
  });

  it("classifies 5xx error as provider_error", () => {
    const result = handleError(new Error("HTTP 503 service unavailable"));
    expect(result.error).toBe("provider_error");
  });

  it("returns internal for unknown Error", () => {
    const result = handleError(new Error("something unexpected"));
    expect(result.error).toBe("internal");
  });

  it("returns internal for non-Error values", () => {
    expect(handleError("string error").error).toBe("internal");
    expect(handleError(null).error).toBe("internal");
    expect(handleError(42).error).toBe("internal");
  });

  it("never throws", () => {
    expect(() => handleError(undefined)).not.toThrow();
    expect(() => handleError({ weird: true })).not.toThrow();
  });
});

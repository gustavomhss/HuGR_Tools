import { describe, it, expect } from "vitest";
import {
  ToolExecutionError,
  handleError,
  noDataError,
  zoneNotFoundError,
  accountNotFoundError,
  validationError,
} from "./cloudflare-errors.js";

describe("ToolExecutionError", () => {
  it("extends Error with code and hint", () => {
    const err = new ToolExecutionError("test_code", "test message", "test hint");
    expect(err).toBeInstanceOf(Error);
    expect(err.name).toBe("ToolExecutionError");
    expect(err.code).toBe("test_code");
    expect(err.message).toBe("test message");
    expect(err.hint).toBe("test hint");
  });
});

describe("handleError", () => {
  it("classifies ToolExecutionError correctly", () => {
    const err = new ToolExecutionError("custom", "msg", "hint", ["s1"]);
    const result = handleError(err);
    expect(result.error).toBe("custom");
    expect(result.message).toBe("msg");
    expect(result.hint).toBe("hint");
    expect(result.suggestions).toEqual(["s1"]);
  });

  it("classifies 429 as rate_limited", () => {
    const result = handleError(new Error("Cloudflare API 429: Too Many Requests"));
    expect(result.error).toBe("rate_limited");
  });

  it("classifies 401 as auth_failed", () => {
    const result = handleError(new Error("Cloudflare API 401: Unauthorized"));
    expect(result.error).toBe("auth_failed");
  });

  it("classifies 403 as forbidden", () => {
    const result = handleError(new Error("Cloudflare API 403: Forbidden"));
    expect(result.error).toBe("forbidden");
  });

  it("classifies timeout", () => {
    const result = handleError(new Error("Timeout after 15000ms"));
    expect(result.error).toBe("timeout");
  });

  it("classifies network error", () => {
    const result = handleError(new Error("fetch failed"));
    expect(result.error).toBe("network_error");
  });

  it("classifies circuit breaker open", () => {
    const result = handleError(new Error("Circuit breaker open for /zones"));
    expect(result.error).toBe("circuit_open");
  });

  it("classifies 5xx as upstream_error", () => {
    const result = handleError(new Error("Cloudflare API 502: Bad Gateway"));
    expect(result.error).toBe("upstream_error");
  });

  it("falls back to internal_error for unknown errors", () => {
    const result = handleError(new Error("something weird"));
    expect(result.error).toBe("internal_error");
    expect(result.message).toBe("An unexpected error occurred while processing your request.");
  });

  it("handles non-Error values safely", () => {
    const result = handleError("string error");
    expect(result.error).toBe("internal_error");
  });

  it("handles null safely", () => {
    const result = handleError(null);
    expect(result.error).toBe("internal_error");
  });

  it("never exposes stack traces or internals", () => {
    const err = new Error("something at /Users/secret/path.ts:42");
    const result = handleError(err);
    expect(result.message).not.toContain("/Users");
    expect(result.message).not.toContain("path.ts");
  });
});

describe("error factories", () => {
  it("noDataError", () => {
    const err = noDataError("zone123", "DNS query");
    expect(err).toBeInstanceOf(ToolExecutionError);
    expect(err.code).toBe("no_data");
    expect(err.message).toContain("zone123");
  });

  it("zoneNotFoundError", () => {
    const err = zoneNotFoundError("example.com");
    expect(err.code).toBe("zone_not_found");
    expect(err.message).toContain("example.com");
  });

  it("accountNotFoundError", () => {
    const err = accountNotFoundError("acc123");
    expect(err.code).toBe("account_not_found");
    expect(err.message).toContain("acc123");
  });

  it("validationError", () => {
    const err = validationError("zone_id", "must not be empty");
    expect(err.code).toBe("validation_error");
    expect(err.message).toContain("zone_id");
  });
});

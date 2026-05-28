import { describe, it, expect } from "vitest";
import {
  ToolExecutionError,
  handleError,
  serviceNotFoundError,
  tierRestrictedError,
  noDataError,
  validationError,
} from "../../src/formatter/errors.js";

describe("ToolExecutionError", () => {
  it("constructs with code, message, and hint", () => {
    const err = new ToolExecutionError("test_code", "test message", "try again");
    expect(err.code).toBe("test_code");
    expect(err.message).toBe("test message");
    expect(err.hint).toBe("try again");
    expect(err.name).toBe("ToolExecutionError");
  });

  it("is an instance of Error", () => {
    const err = new ToolExecutionError("code", "msg", "hint");
    expect(err).toBeInstanceOf(Error);
  });

  it("can include optional suggestions", () => {
    const err = new ToolExecutionError("code", "msg", "hint", ["try A", "try B"]);
    expect(err.suggestions).toEqual(["try A", "try B"]);
  });

  it("suggestions are undefined when not provided", () => {
    const err = new ToolExecutionError("code", "msg", "hint");
    expect(err.suggestions).toBeUndefined();
  });
});

describe("handleError", () => {
  it("returns ToolError format for ToolExecutionError", () => {
    const err = new ToolExecutionError("my_code", "my message", "my hint", ["s1"]);
    const result = handleError(err);
    expect(result).toEqual({
      error: "my_code",
      message: "my message",
      hint: "my hint",
      suggestions: ["s1"],
    });
  });

  it("classifies 429 rate limit errors", () => {
    const result = handleError(new Error("HTTP 429 Too Many Requests"));
    expect(result.error).toBe("rate_limited");
    expect(result.message).toContain("rate limit");
  });

  it("classifies 'rate limit' text errors", () => {
    const result = handleError(new Error("rate limit exceeded"));
    expect(result.error).toBe("rate_limited");
  });

  it("classifies 401 auth errors", () => {
    const result = handleError(new Error("HTTP 401"));
    expect(result.error).toBe("auth_failed");
    expect(result.hint).toContain("DD-API-KEY");
  });

  it("classifies Unauthorized text errors", () => {
    const result = handleError(new Error("Unauthorized access"));
    expect(result.error).toBe("auth_failed");
  });

  it("classifies 403 forbidden errors", () => {
    const result = handleError(new Error("HTTP 403"));
    expect(result.error).toBe("forbidden");
    expect(result.hint).toContain("permissions");
  });

  it("classifies Forbidden text errors", () => {
    const result = handleError(new Error("Forbidden resource"));
    expect(result.error).toBe("forbidden");
  });

  it("classifies timeout errors", () => {
    const result = handleError(new Error("Request timeout after 30s"));
    expect(result.error).toBe("timeout");
    expect(result.hint).toContain("shorter timeframe");
  });

  it("classifies Timeout (capitalized) errors", () => {
    const result = handleError(new Error("Timeout reached"));
    expect(result.error).toBe("timeout");
  });

  it("classifies ECONNREFUSED network errors", () => {
    const result = handleError(new Error("connect ECONNREFUSED 127.0.0.1:443"));
    expect(result.error).toBe("network_error");
    expect(result.hint).toContain("network connectivity");
  });

  it("classifies 'fetch failed' network errors", () => {
    const result = handleError(new Error("fetch failed"));
    expect(result.error).toBe("network_error");
  });

  it("returns safe internal_error for unknown Error instances", () => {
    const result = handleError(new Error("some random internal problem /usr/local/path"));
    expect(result.error).toBe("internal_error");
    expect(result.message).not.toContain("/usr/local");
    expect(result.message).toBe("An unexpected error occurred while processing your request.");
  });

  it("returns safe internal_error for non-Error values", () => {
    const result = handleError("just a string");
    expect(result.error).toBe("internal_error");
    expect(result.message).toBe("An unexpected error occurred while processing your request.");
  });

  it("returns safe internal_error for null", () => {
    const result = handleError(null);
    expect(result.error).toBe("internal_error");
  });

  it("returns safe internal_error for undefined", () => {
    const result = handleError(undefined);
    expect(result.error).toBe("internal_error");
  });

  it("never leaks internal paths or stack traces", () => {
    const err = new Error("Failed at /home/user/app/secrets.js:42");
    const result = handleError(err);
    expect(result.message).not.toContain("/home");
    expect(result.message).not.toContain("secrets");
    expect(result.message).not.toContain(":42");
  });
});

describe("serviceNotFoundError", () => {
  it("returns ToolExecutionError with correct code", () => {
    const err = serviceNotFoundError("nonexistent-svc");
    expect(err).toBeInstanceOf(ToolExecutionError);
    expect(err.code).toBe("service_not_found");
  });

  it("includes the service name in the message", () => {
    const err = serviceNotFoundError("my-service");
    expect(err.message).toContain("my-service");
  });

  it("suggests the first available service when provided", () => {
    const err = serviceNotFoundError("web-ap", ["web-api", "web-app", "auth-service"]);
    expect(err.message).toContain("Did you mean 'web-api'?");
    expect(err.suggestions).toEqual(["web-api", "web-app", "auth-service"]);
  });

  it("limits suggestions to 5", () => {
    const available = ["a", "b", "c", "d", "e", "f", "g"];
    const err = serviceNotFoundError("x", available);
    expect(err.suggestions).toHaveLength(5);
  });

  it("provides hint about listing services", () => {
    const err = serviceNotFoundError("svc");
    expect(err.hint).toContain("service_health()");
  });

  it("omits 'Did you mean' when no available services", () => {
    const err = serviceNotFoundError("svc");
    expect(err.message).not.toContain("Did you mean");
  });
});

describe("tierRestrictedError", () => {
  it("returns ToolExecutionError with tier_restricted code", () => {
    const err = tierRestrictedError("root_cause", "free");
    expect(err).toBeInstanceOf(ToolExecutionError);
    expect(err.code).toBe("tier_restricted");
  });

  it("includes tool name and current tier in message", () => {
    const err = tierRestrictedError("root_cause", "free");
    expect(err.message).toContain("root_cause");
    expect(err.message).toContain("free");
    expect(err.message).toContain("PRO");
  });

  it("provides upgrade hint", () => {
    const err = tierRestrictedError("root_cause", "free");
    expect(err.hint).toContain("Upgrade");
    expect(err.hint).toContain("hugr.dev");
  });
});

describe("noDataError", () => {
  it("returns ToolExecutionError with no_data code", () => {
    const err = noDataError("web-api", "1h");
    expect(err).toBeInstanceOf(ToolExecutionError);
    expect(err.code).toBe("no_data");
  });

  it("includes service and timeframe in message", () => {
    const err = noDataError("payments", "24h");
    expect(err.message).toContain("payments");
    expect(err.message).toContain("24h");
  });

  it("hints at trying a longer timeframe", () => {
    const err = noDataError("svc", "1h");
    expect(err.hint).toContain("longer timeframe");
  });
});

describe("validationError", () => {
  it("returns ToolExecutionError with validation_error code", () => {
    const err = validationError("timeframe", "must be a positive duration");
    expect(err).toBeInstanceOf(ToolExecutionError);
    expect(err.code).toBe("validation_error");
  });

  it("includes field name and message", () => {
    const err = validationError("service", "cannot be empty");
    expect(err.message).toContain("service");
    expect(err.message).toContain("cannot be empty");
  });

  it("provides generic retry hint", () => {
    const err = validationError("field", "bad value");
    expect(err.hint).toContain("Check the parameter");
  });
});

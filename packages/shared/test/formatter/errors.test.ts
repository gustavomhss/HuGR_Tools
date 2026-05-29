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
  it("preserves code, message, hint and name", () => {
    const err = new ToolExecutionError("auth_failed", "bad key", "check your key");
    expect(err.code).toBe("auth_failed");
    expect(err.message).toBe("bad key");
    expect(err.hint).toBe("check your key");
    expect(err.name).toBe("ToolExecutionError");
  });

  it("is an instance of Error", () => {
    expect(new ToolExecutionError("internal_error", "oops", "retry")).toBeInstanceOf(Error);
  });

  it("preserves optional suggestions array", () => {
    const err = new ToolExecutionError("service_not_found", "msg", "hint", ["svc-a", "svc-b"]);
    expect(err.suggestions).toEqual(["svc-a", "svc-b"]);
  });
});

describe("handleError — ToolExecutionError passthrough", () => {
  it("returns ToolError matching ToolExecutionError fields", () => {
    const err = new ToolExecutionError("tier_restricted", "need pro", "upgrade");
    const result = handleError(err);
    expect(result.error).toBe("tier_restricted");
    expect(result.message).toBe("need pro");
    expect(result.hint).toBe("upgrade");
  });
});

describe("handleError — HTTP status classification", () => {
  it("classifies 429 as rate_limited", () => {
    expect(handleError(new Error("Datadog API 429: Too Many Requests")).error).toBe("rate_limited");
  });

  it("classifies 'rate limit' message as rate_limited", () => {
    expect(handleError(new Error("rate limit exceeded")).error).toBe("rate_limited");
  });

  it("classifies 401 as auth_failed", () => {
    expect(handleError(new Error("Datadog API 401: Unauthorized")).error).toBe("auth_failed");
  });

  it("classifies 'Unauthorized' as auth_failed", () => {
    expect(handleError(new Error("Unauthorized access")).error).toBe("auth_failed");
  });

  it("classifies 403 as forbidden", () => {
    expect(handleError(new Error("Datadog API 403: Forbidden")).error).toBe("forbidden");
  });

  it("classifies timeout as timeout", () => {
    expect(handleError(new Error("Timeout after 10000ms (/v1/monitor)")).error).toBe("timeout");
  });

  it("classifies ECONNREFUSED as network_error", () => {
    expect(handleError(new Error("ECONNREFUSED 127.0.0.1:443")).error).toBe("network_error");
  });

  it("classifies fetch failed as network_error", () => {
    expect(handleError(new Error("fetch failed")).error).toBe("network_error");
  });

  it("returns internal_error for unknown Error", () => {
    expect(handleError(new Error("something unexpected")).error).toBe("internal_error");
  });

  it("returns internal_error for non-Error values", () => {
    expect(handleError("string error").error).toBe("internal_error");
    expect(handleError(null).error).toBe("internal_error");
    expect(handleError(undefined).error).toBe("internal_error");
  });
});

describe("error factory functions", () => {
  it("serviceNotFoundError produces service_not_found code with correct message", () => {
    const err = serviceNotFoundError("my-service", ["similar-service"]);
    expect(err.code).toBe("service_not_found");
    expect(err.message).toContain("my-service");
    expect(err.suggestions).toContain("similar-service");
  });

  it("serviceNotFoundError without available list omits did-you-mean", () => {
    const err = serviceNotFoundError("ghost-svc");
    expect(err.message).not.toContain("Did you mean");
  });

  it("tierRestrictedError produces tier_restricted code", () => {
    const err = tierRestrictedError("root_cause_analysis", "free");
    expect(err.code).toBe("tier_restricted");
    expect(err.message).toContain("root_cause_analysis");
    expect(err.message).toContain("free");
  });

  it("noDataError produces no_data code", () => {
    const err = noDataError("payment-svc", "1h");
    expect(err.code).toBe("no_data");
    expect(err.message).toContain("payment-svc");
    expect(err.message).toContain("1h");
  });

  it("validationError produces validation_error code", () => {
    const err = validationError("from", "must be before to");
    expect(err.code).toBe("validation_error");
    expect(err.message).toContain("from");
    expect(err.message).toContain("must be before to");
  });
});

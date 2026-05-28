import { describe, it, expect, vi } from "vitest";
import { withRetry } from "../../src/http/retry.js";
import { ToolExecutionError } from "../../src/formatter/errors.js";

describe("withRetry", () => {
  it("returns immediately on success", async () => {
    const fn = vi.fn().mockResolvedValue("ok");
    const result = await withRetry(fn, { maxRetries: 3 });
    expect(result).toBe("ok");
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("retries on 500 error and succeeds", async () => {
    const fn = vi.fn()
      .mockRejectedValueOnce(new Error("HTTP 500 server error"))
      .mockResolvedValue("ok");
    const result = await withRetry(fn, { maxRetries: 2, baseDelayMs: 0, maxDelayMs: 0 });
    expect(result).toBe("ok");
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it("retries on 429 and succeeds", async () => {
    const fn = vi.fn()
      .mockRejectedValueOnce(new Error("HTTP 429 rate limited"))
      .mockResolvedValue("data");
    const result = await withRetry(fn, { maxRetries: 2, baseDelayMs: 0, maxDelayMs: 0 });
    expect(result).toBe("data");
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it("gives up after maxRetries", async () => {
    const fn = vi.fn().mockRejectedValue(new Error("HTTP 503 unavailable"));
    await expect(
      withRetry(fn, { maxRetries: 2, baseDelayMs: 0, maxDelayMs: 0 }),
    ).rejects.toThrow("HTTP 503");
    expect(fn).toHaveBeenCalledTimes(3); // 1 initial + 2 retries
  });

  it("does not retry 400 (non-retryable)", async () => {
    const fn = vi.fn().mockRejectedValue(new Error("HTTP 400 bad request"));
    await expect(
      withRetry(fn, { maxRetries: 3, baseDelayMs: 0, maxDelayMs: 0 }),
    ).rejects.toThrow("HTTP 400");
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("does not retry 401 (non-retryable)", async () => {
    const fn = vi.fn().mockRejectedValue(new Error("HTTP 401 unauthorized"));
    await expect(
      withRetry(fn, { maxRetries: 3, baseDelayMs: 0, maxDelayMs: 0 }),
    ).rejects.toThrow("HTTP 401");
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("does not retry ToolExecutionError (always fatal)", async () => {
    const err = new ToolExecutionError("auth_invalid", "bad key", "re-auth");
    const fn = vi.fn().mockRejectedValue(err);
    await expect(
      withRetry(fn, { maxRetries: 3, baseDelayMs: 0, maxDelayMs: 0 }),
    ).rejects.toThrow(ToolExecutionError);
    expect(fn).toHaveBeenCalledTimes(1);
  });
});

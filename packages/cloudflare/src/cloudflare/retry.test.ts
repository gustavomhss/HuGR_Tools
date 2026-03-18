import { describe, it, expect, vi } from "vitest";
import { withRetry } from "./retry.js";
import { ToolExecutionError } from "../formatter/errors.js";

describe("withRetry", () => {
  it("returns immediately on success", async () => {
    const fn = vi.fn().mockResolvedValue("ok");
    const result = await withRetry(fn);
    expect(result).toBe("ok");
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("retries on 429 and succeeds", async () => {
    const fn = vi.fn()
      .mockRejectedValueOnce(new Error("Cloudflare API 429: rate limited"))
      .mockResolvedValue("ok");
    const result = await withRetry(fn, { baseDelayMs: 1, maxDelayMs: 1 });
    expect(result).toBe("ok");
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it("retries on 500 and succeeds", async () => {
    const fn = vi.fn()
      .mockRejectedValueOnce(new Error("Cloudflare API 500: Internal Server Error"))
      .mockResolvedValue("ok");
    const result = await withRetry(fn, { baseDelayMs: 1, maxDelayMs: 1 });
    expect(result).toBe("ok");
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it("does NOT retry on 400 (non-retryable)", async () => {
    const fn = vi.fn()
      .mockRejectedValue(new Error("Cloudflare API 400: Bad Request"));
    await expect(withRetry(fn, { baseDelayMs: 1 })).rejects.toThrow("400");
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("does NOT retry on 401 (non-retryable)", async () => {
    const fn = vi.fn()
      .mockRejectedValue(new Error("Cloudflare API 401: Unauthorized"));
    await expect(withRetry(fn, { baseDelayMs: 1 })).rejects.toThrow("401");
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("does NOT retry on 403 (non-retryable)", async () => {
    const fn = vi.fn()
      .mockRejectedValue(new Error("Cloudflare API 403: Forbidden"));
    await expect(withRetry(fn, { baseDelayMs: 1 })).rejects.toThrow("403");
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("exhausts retries then throws last error", async () => {
    const fn = vi.fn().mockRejectedValue(new Error("Cloudflare API 502: Bad Gateway"));
    await expect(withRetry(fn, { maxRetries: 2, baseDelayMs: 1, maxDelayMs: 1 }))
      .rejects.toThrow("502");
    expect(fn).toHaveBeenCalledTimes(3); // initial + 2 retries
  });

  it("retries non-HTTP errors (network failures)", async () => {
    const fn = vi.fn()
      .mockRejectedValueOnce(new Error("fetch failed"))
      .mockResolvedValue("ok");
    const result = await withRetry(fn, { baseDelayMs: 1, maxDelayMs: 1 });
    expect(result).toBe("ok");
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it("wraps non-Error throws into Error", async () => {
    const fn = vi.fn().mockRejectedValue("string error");
    await expect(withRetry(fn, { maxRetries: 0 })).rejects.toThrow("string error");
  });

  it("does NOT retry ToolExecutionError (always fatal)", async () => {
    const fn = vi.fn().mockRejectedValue(
      new ToolExecutionError("cloudflare_error", "error 9106: Missing auth", "Check token"),
    );
    await expect(withRetry(fn, { baseDelayMs: 1 })).rejects.toBeInstanceOf(ToolExecutionError);
    expect(fn).toHaveBeenCalledTimes(1); // no retries
  });
});

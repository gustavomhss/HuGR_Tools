import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { withRetry } from "../../src/datadog/retry.js";

describe("withRetry", () => {
  // Successful on first try
  it("returns result on first successful call", async () => {
    const fn = vi.fn().mockResolvedValue("success");
    const result = await withRetry(fn);
    expect(result).toBe("success");
    expect(fn).toHaveBeenCalledTimes(1);
  });

  // Retries on 429
  it("retries on 429 (rate limited) and succeeds", async () => {
    const fn = vi.fn()
      .mockRejectedValueOnce(new Error("Datadog API 429: Too Many Requests"))
      .mockResolvedValue("ok after retry");

    const result = await withRetry(fn, { maxRetries: 3, baseDelayMs: 1, maxDelayMs: 5 });
    expect(result).toBe("ok after retry");
    expect(fn).toHaveBeenCalledTimes(2);
  });

  // Retries on 5xx
  it("retries on 500 (server error) and succeeds", async () => {
    const fn = vi.fn()
      .mockRejectedValueOnce(new Error("Datadog API 500: Internal Server Error"))
      .mockResolvedValue("recovered");

    const result = await withRetry(fn, { maxRetries: 3, baseDelayMs: 1, maxDelayMs: 5 });
    expect(result).toBe("recovered");
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it("retries on 502 (bad gateway)", async () => {
    const fn = vi.fn()
      .mockRejectedValueOnce(new Error("Datadog API 502: Bad Gateway"))
      .mockResolvedValue("ok");

    const result = await withRetry(fn, { maxRetries: 3, baseDelayMs: 1, maxDelayMs: 5 });
    expect(result).toBe("ok");
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it("retries on 503 (service unavailable)", async () => {
    const fn = vi.fn()
      .mockRejectedValueOnce(new Error("Datadog API 503: Service Unavailable"))
      .mockResolvedValue("ok");

    const result = await withRetry(fn, { maxRetries: 3, baseDelayMs: 1, maxDelayMs: 5 });
    expect(result).toBe("ok");
    expect(fn).toHaveBeenCalledTimes(2);
  });

  // Does NOT retry on non-retryable 4xx
  it("does NOT retry on 400 (bad request)", async () => {
    const fn = vi.fn().mockRejectedValue(new Error("Datadog API 400: Bad Request"));
    await expect(withRetry(fn, { maxRetries: 3 })).rejects.toThrow("400");
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("does NOT retry on 401 (unauthorized)", async () => {
    const fn = vi.fn().mockRejectedValue(new Error("Datadog API 401: Unauthorized"));
    await expect(withRetry(fn, { maxRetries: 3 })).rejects.toThrow("401");
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("does NOT retry on 403 (forbidden)", async () => {
    const fn = vi.fn().mockRejectedValue(new Error("Datadog API 403: Forbidden"));
    await expect(withRetry(fn, { maxRetries: 3 })).rejects.toThrow("403");
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("does NOT retry on 404 (not found)", async () => {
    const fn = vi.fn().mockRejectedValue(new Error("Datadog API 404: Not Found"));
    await expect(withRetry(fn, { maxRetries: 3 })).rejects.toThrow("404");
    expect(fn).toHaveBeenCalledTimes(1);
  });

  // Max retries respected
  it("throws after max retries exhausted on 5xx", async () => {
    const fn = vi.fn().mockRejectedValue(new Error("Datadog API 500: Internal Server Error"));
    await expect(
      withRetry(fn, { maxRetries: 2, baseDelayMs: 1, maxDelayMs: 5 }),
    ).rejects.toThrow("500");
    expect(fn).toHaveBeenCalledTimes(3); // initial + 2 retries
  });

  it("throws after max retries exhausted on 429", async () => {
    const fn = vi.fn().mockRejectedValue(new Error("Datadog API 429: Too Many Requests"));
    await expect(
      withRetry(fn, { maxRetries: 1, baseDelayMs: 1, maxDelayMs: 5 }),
    ).rejects.toThrow("429");
    expect(fn).toHaveBeenCalledTimes(2); // initial + 1 retry
  });

  // Retries network errors
  it("retries on generic network errors (no HTTP status)", async () => {
    const fn = vi.fn()
      .mockRejectedValueOnce(new Error("fetch failed"))
      .mockResolvedValue("recovered");

    const result = await withRetry(fn, { maxRetries: 3, baseDelayMs: 1, maxDelayMs: 5 });
    expect(result).toBe("recovered");
    expect(fn).toHaveBeenCalledTimes(2);
  });

  // Default options
  it("uses default maxRetries=3 when no options provided", async () => {
    let callCount = 0;
    const fn = vi.fn().mockImplementation(() => {
      callCount++;
      if (callCount <= 4) return Promise.reject(new Error("Datadog API 500: fail"));
      return Promise.resolve("ok");
    });

    await expect(
      withRetry(fn, { baseDelayMs: 1, maxDelayMs: 5 }),
    ).rejects.toThrow("500");
    expect(fn).toHaveBeenCalledTimes(4); // initial + 3 retries
  });

  // Non-Error thrown
  it("wraps non-Error throws into Error", async () => {
    const fn = vi.fn()
      .mockRejectedValueOnce("string error")
      .mockResolvedValue("ok");

    const result = await withRetry(fn, { maxRetries: 3, baseDelayMs: 1, maxDelayMs: 5 });
    expect(result).toBe("ok");
  });
});

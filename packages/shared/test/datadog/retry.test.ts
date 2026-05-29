import { describe, it, expect, vi } from "vitest";
import { withRetry } from "../../src/datadog/retry.js";

describe("withRetry", () => {
  it("returns immediately on first success", async () => {
    const fn = vi.fn().mockResolvedValue("ok");
    const result = await withRetry(fn, { maxRetries: 3 });
    expect(result).toBe("ok");
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("retries on 500 error and succeeds on second attempt", async () => {
    const fn = vi.fn()
      .mockRejectedValueOnce(new Error("Datadog API 500: Internal Server Error"))
      .mockResolvedValue("data");
    const result = await withRetry(fn, { maxRetries: 2, baseDelayMs: 0, maxDelayMs: 0 });
    expect(result).toBe("data");
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it("retries on 429 rate limit error", async () => {
    const fn = vi.fn()
      .mockRejectedValueOnce(new Error("Datadog API 429: Too Many Requests"))
      .mockResolvedValue("ok");
    const result = await withRetry(fn, { maxRetries: 2, baseDelayMs: 0, maxDelayMs: 0 });
    expect(result).toBe("ok");
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it("does not retry on 401 (non-retryable)", async () => {
    const fn = vi.fn().mockRejectedValue(new Error("Datadog API 401: Unauthorized"));
    await expect(
      withRetry(fn, { maxRetries: 3, baseDelayMs: 0, maxDelayMs: 0 }),
    ).rejects.toThrow("401");
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("does not retry on 403 (non-retryable)", async () => {
    const fn = vi.fn().mockRejectedValue(new Error("Datadog API 403: Forbidden"));
    await expect(
      withRetry(fn, { maxRetries: 3, baseDelayMs: 0, maxDelayMs: 0 }),
    ).rejects.toThrow("403");
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("does not retry on 404 (non-retryable)", async () => {
    const fn = vi.fn().mockRejectedValue(new Error("Datadog API 404: Not Found"));
    await expect(
      withRetry(fn, { maxRetries: 3, baseDelayMs: 0, maxDelayMs: 0 }),
    ).rejects.toThrow("404");
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("exhausts maxRetries and throws last error", async () => {
    const fn = vi.fn().mockRejectedValue(new Error("Datadog API 503: Service Unavailable"));
    await expect(
      withRetry(fn, { maxRetries: 2, baseDelayMs: 0, maxDelayMs: 0 }),
    ).rejects.toThrow("503");
    expect(fn).toHaveBeenCalledTimes(3); // 1 initial + 2 retries
  });

  it("retries on network-level error (no status code)", async () => {
    const fn = vi.fn()
      .mockRejectedValueOnce(new Error("fetch failed"))
      .mockResolvedValue("recovered");
    const result = await withRetry(fn, { maxRetries: 2, baseDelayMs: 0, maxDelayMs: 0 });
    expect(result).toBe("recovered");
    expect(fn).toHaveBeenCalledTimes(2);
  });
});

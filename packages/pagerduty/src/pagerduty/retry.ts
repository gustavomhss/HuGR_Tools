// Retry + exponential backoff with jitter
// Retries: 429, 5xx, timeout, network errors
// Fatal (no retry): 400, 401, 403, 404, ToolExecutionError

import { ToolExecutionError } from "../formatter/errors.js";

export interface RetryOptions {
  maxRetries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
}

const DEFAULT_OPTIONS: Required<RetryOptions> = {
  maxRetries: 3,
  baseDelayMs: 1_000,
  maxDelayMs: 10_000,
};

function isRetryable(status: number): boolean {
  return status === 429 || status >= 500;
}

function jitter(ms: number): number {
  return ms * (0.5 + Math.random() * 0.5);
}

export async function withRetry<T>(
  fn: () => Promise<T>,
  opts?: RetryOptions,
): Promise<T> {
  const { maxRetries, baseDelayMs, maxDelayMs } = {
    ...DEFAULT_OPTIONS,
    ...opts,
  };

  let lastError: Error | undefined;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (error) {
      // ToolExecutionError is always fatal (business/auth errors, never retry)
      if (error instanceof ToolExecutionError) throw error;

      lastError = error instanceof Error ? error : new Error(String(error));

      // Check if this is a non-retryable HTTP error
      const statusMatch = lastError.message.match(/\b(4\d{2}|5\d{2})\b/);
      if (statusMatch) {
        const status = parseInt(statusMatch[1]!, 10);
        if (!isRetryable(status)) throw lastError;
      }

      if (attempt === maxRetries) break;

      // Exponential backoff with jitter
      const delay = Math.min(baseDelayMs * Math.pow(2, attempt), maxDelayMs);
      await sleep(jitter(delay));
    }
  }

  throw lastError ?? new Error("withRetry: max retries exceeded");
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

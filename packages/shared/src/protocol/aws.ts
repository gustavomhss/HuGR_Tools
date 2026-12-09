// AWS call helpers: throttling-aware retry with jittered backoff, bounded
// pagination, and bounded-concurrency mapping. Read-only by construction —
// callers pass Describe/List/Get commands only.

export interface RetryPolicy {
  maxAttempts: number;
  baseDelayMs: number;
  maxDelayMs: number;
  sleep: (ms: number) => Promise<void>;
}

const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Resolve retry policy from host env.
 * HUGR_AWS_RETRY_ATTEMPTS (default 3, 1..8), HUGR_AWS_RETRY_BASE_MS (default 250, 0..5000).
 */
export function resolveRetryPolicy(env?: Record<string, unknown>): RetryPolicy {
  const num = (k: string, d: number, lo: number, hi: number) => {
    const n = Number(env?.[k]);
    return typeof env?.[k] === "string" && Number.isFinite(n) && n >= lo && n <= hi ? n : d;
  };
  return {
    maxAttempts: num("HUGR_AWS_RETRY_ATTEMPTS", 3, 1, 8),
    baseDelayMs: num("HUGR_AWS_RETRY_BASE_MS", 250, 0, 5_000),
    maxDelayMs: 8_000,
    sleep: realSleep,
  };
}

interface AwsErr {
  name?: string;
  $retryable?: { throttling?: boolean };
  $metadata?: { httpStatusCode?: number };
}

const THROTTLE_NAMES = /Throttl|RequestLimitExceeded|TooManyRequests|RequestThrottled|SlowDown|ProvisionedThroughputExceeded|Rate exceeded/i;

export function isRetryableAwsError(err: unknown): boolean {
  const e = (err ?? {}) as AwsErr;
  if (e.$retryable) return true;
  if (THROTTLE_NAMES.test(String(e.name ?? "")) || THROTTLE_NAMES.test(String((err as Error)?.message ?? ""))) return true;
  const s = e.$metadata?.httpStatusCode;
  return typeof s === "number" && (s === 429 || s >= 500);
}

/** Retry throttling / 5xx with full-jitter exponential backoff. Non-retryable errors rethrow immediately. */
export async function withAwsRetry<T>(fn: () => Promise<T>, policy: RetryPolicy): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= policy.maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (!isRetryableAwsError(err) || attempt === policy.maxAttempts) throw err;
      const cap = Math.min(policy.maxDelayMs, policy.baseDelayMs * 2 ** (attempt - 1));
      await policy.sleep(Math.random() * cap);
    }
  }
  throw lastErr;
}

export interface PageResult<TItem> {
  items: TItem[];
  pages: number;
  truncated: boolean;
}

/**
 * Drain a token-paginated API up to `maxPages`.
 * @param fetchPage called with the previous page's token (undefined first)
 * @returns items + whether the cap truncated the listing
 */
export async function paginate<TPage, TItem>(
  fetchPage: (token: string | undefined) => Promise<TPage>,
  getItems: (page: TPage) => TItem[] | undefined,
  getNext: (page: TPage) => string | undefined,
  maxPages: number,
): Promise<PageResult<TItem>> {
  const items: TItem[] = [];
  let token: string | undefined;
  let pages = 0;
  do {
    const page = await fetchPage(token);
    pages++;
    items.push(...(getItems(page) ?? []));
    token = getNext(page);
  } while (token && pages < maxPages);
  return { items, pages, truncated: !!token };
}

/** Map with bounded concurrency; results keep input order. Rejections become `undefined` + collected errors. */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T, i: number) => Promise<R>): Promise<{ results: Array<R | undefined>; errors: unknown[] }> {
  const results: Array<R | undefined> = new Array(items.length);
  const errors: unknown[] = [];
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      try {
        results[i] = await fn(items[i]!, i);
      } catch (err) {
        results[i] = undefined;
        errors.push(err);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
  return { results, errors };
}

/** Account id from any ARN (arn:aws:service:region:ACCOUNT:…). */
export function accountFromArn(arn: string | undefined): string | undefined {
  const parts = (arn ?? "").split(":");
  return parts.length >= 5 && /^\d{12}$/.test(parts[4]!) ? parts[4] : undefined;
}

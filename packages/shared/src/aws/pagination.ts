// Shared bound resolver for AWS paginated handlers.
// Reads HUGR_MAX_PAGES from ctx.env (CF wrangler [vars]) with sensible bounds + fallback.
//
// Range: 1..200 (200 pages × 50 items = 10K items cap)
// Default: 10
//
// See docs/architecture/MAX_PAGES.md for tuning guidance.

const DEFAULT_MAX_PAGES = 10;
const MIN_MAX_PAGES = 1;
const MAX_MAX_PAGES = 200;

export function resolveMaxPages(env?: Record<string, unknown>): number {
  const raw = env?.["HUGR_MAX_PAGES"];
  if (typeof raw === "string") {
    const n = Number(raw);
    if (Number.isFinite(n) && n >= MIN_MAX_PAGES && n <= MAX_MAX_PAGES) {
      return Math.floor(n);
    }
  }
  return DEFAULT_MAX_PAGES;
}

// StripeReader — read-only, auto-paging view over the repo's StripeClient (kernel BaseHttpClient).
// Stripe expects arrays as indexed keys (types[0]=a&types[1]=b), which the StripeClient scalar-param API can carry.
import type { StripeClient } from "../adapter/client.js";
import type { ListResult, StripeEvent, StripeList } from "./types.js";

export type QueryValue = string | number | boolean | readonly (string | number)[] | undefined | null;

/** Flattens array params to Stripe's indexed form and drops undefined/null. */
export function flattenParams(params: Record<string, QueryValue>): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null) continue;
    if (Array.isArray(v)) v.forEach((item, i) => (out[`${k}[${i}]`] = item));
    else out[k] = v as string | number | boolean;
  }
  return out;
}

export class StripeReader {
  constructor(private readonly client: StripeClient) {}

  get<T>(path: string, params: Record<string, QueryValue> = {}): Promise<T> {
    return this.client.get<T>(path, flattenParams(params));
  }

  /** Auto-paging list (starting_after). Items must have `id`. Stops at `maxPages`; `truncated` says Stripe still had more. */
  async list<T extends { id: string }>(path: string, params: Record<string, QueryValue> = {}, maxPages = 5): Promise<ListResult<T>> {
    const out: T[] = [];
    let cursor: string | undefined;
    let pages = 0;
    let hasMore = true;
    while (hasMore && pages < maxPages) {
      const page = await this.get<StripeList<T>>(path, { limit: 100, ...params, ...(cursor ? { starting_after: cursor } : {}) });
      pages++;
      out.push(...page.data);
      hasMore = page.has_more && page.data.length > 0;
      cursor = page.data[page.data.length - 1]?.id;
    }
    return { data: out, truncated: hasMore, pages };
  }

  /** Events of the given types with created in [gte, lt). */
  listEvents<O>(types: string[], gte: number, lt: number, maxPages = 5, extra: Record<string, QueryValue> = {}): Promise<ListResult<StripeEvent<O>>> {
    return this.list<StripeEvent<O>>(
      "/v1/events",
      { ...(types.length === 1 ? { type: types[0] } : { types }), "created[gte]": gte, "created[lt]": lt, ...extra },
      maxPages,
    );
  }
}

import { z } from "zod";

export const ResourceCatalogReviewInput = z.object({
  account_id: z.string().max(1024).describe(
    "The Cloudflare account ID whose resource library catalog will be audited",
  ),
  staleness_threshold_days: z.number().optional().default(90).describe(
    "Number of days since last modification after which an application is classified as stale. Applications unmodified beyond 2x this threshold are classified as deprecated.",
  ),
}).strict();

export type ResourceCatalogReviewParams = z.infer<typeof ResourceCatalogReviewInput>;

import { z } from "zod";

export const PerformanceRegressionAnalysisInput = z.object({
  zone_id: z.string().max(1024).describe(
    "The Cloudflare zone ID hosting the affected pages to investigate for regression"
  ),
  page_url: z.string().max(2048).describe(
    "The full URL of the affected page to investigate for performance regression (e.g. https://example.com/checkout)"
  ),
  regression_start_time: z.string().max(1024).optional().nullable().default(null).describe(
    "Approximate regression onset time or deployment timestamp in ISO 8601 format used as the before/after split point for metric segmentation"
  ),
  region: z.string().max(256).optional().nullable().default(null).describe(
    "Geographic region filter for Observatory speed tests (e.g. us-central1, eu-west1) to scope results to a specific PoP"
  ),
}).strict();

export type PerformanceRegressionAnalysisParams = z.infer<typeof PerformanceRegressionAnalysisInput>;

import { z } from "zod";

export const MonetizationHealthCheckInput = z.object({
  account_id: z.string().describe(
    "Cloudflare account ID to assess for monetization health and billing standing",
  ),
  zone_ids: z.array(z.string()).describe(
    "Array of zone IDs to check for pay-per-crawl eligibility and configuration status",
  ),
  zone_id: z.string().optional().describe(
    "Specific zone ID for detailed zone-level pay-per-crawl configuration review; defaults to first element of zone_ids if omitted",
  ),
}).strict();

export type MonetizationHealthCheckParams = z.infer<typeof MonetizationHealthCheckInput>;

import { z } from "zod";

export const ZarazMigrationReadinessInput = z.object({
  zone_ids: z.array(z.string().max(100)).describe(
    "List of Cloudflare zone IDs to assess for Zaraz migration readiness. Must contain at least one zone ID, unless zone_name_pattern is provided."
  ),
  zone_name_pattern: z.string().max(4096).nullable().optional().default(null).describe(
    "Domain name or partial match pattern used to discover additional zone IDs via GET /zones (e.g. 'example.com'). Used when zone IDs are not fully known in advance."
  ),
  migration_context: z.string().max(10000).optional().default("").describe(
    "Description of the planned Zaraz tag changes included in the readiness report for documentation context (e.g. 'Replace Google Analytics UA tag with GA4')."
  ),
  history_limit: z.number().optional().default(5).describe(
    "Maximum number of configuration history entries to retrieve per zone from the Zaraz history/configs endpoint."
  ),
}).strict();

export type ZarazMigrationReadinessParams = z.infer<typeof ZarazMigrationReadinessInput>;

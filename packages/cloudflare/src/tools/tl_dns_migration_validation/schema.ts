import { z } from "zod";

export const DnsMigrationValidationInput = z.object({
  domain_names: z.array(z.string().max(100)).describe(
    "List of domain names being migrated to validate (e.g., ['example.com', 'another.com']). Each domain must correspond to a zone already added to the Cloudflare account."
  ),
  per_page: z.number().optional().default(100).describe(
    "Number of DNS records to return per page when listing records for each zone. Higher values reduce pagination calls for large zones."
  ),
}).strict();

export type DnsMigrationValidationParams = z.infer<typeof DnsMigrationValidationInput>;

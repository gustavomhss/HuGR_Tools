import { z } from "zod";

export const SslValidationDiagnosisInput = z.object({
  zone_id: z.string().max(1024).describe(
    "The Cloudflare Zone ID that owns the custom hostnames to diagnose",
  ),
  account_id: z.string().max(1024).describe(
    "The Cloudflare Account ID used to retrieve account-level SSL settings for systematic issue detection",
  ),
  hostname_ids: z
    .array(z.string().max(100))
    .nullable()
    .optional()
    .default(null)
    .describe(
      "Optional list of specific custom hostname IDs to diagnose; if omitted all pending-validation hostnames in the zone are diagnosed",
    ),
  per_page: z
    .number()
    .optional()
    .default(50)
    .describe(
      "Number of custom hostnames to retrieve per page when listing all hostnames in the zone",
    ),
}).strict();

export type SslValidationDiagnosisParams = z.infer<typeof SslValidationDiagnosisInput>;

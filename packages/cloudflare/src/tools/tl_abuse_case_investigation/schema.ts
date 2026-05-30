import { z } from "zod";

export const AbuseCaseInvestigationInput = z.object({
  account_id: z.string().max(1024).describe(
    "The Cloudflare account ID that owns the abuse reports being investigated"
  ),
  report_id: z.string().max(1024).describe(
    "The specific abuse report ID to investigate for case details, email thread, and mitigation history"
  ),
}).strict();

export type AbuseCaseInvestigationParams = z.infer<typeof AbuseCaseInvestigationInput>;

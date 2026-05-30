import { z } from "zod";

export const JurisdictionComplianceAssessmentInput = z.object({
  country: z.string().max(256).describe(
    "ISO 3166-1 alpha-2 country code of the jurisdiction to assess for tax compliance readiness (e.g., 'DE', 'FR', 'AU').",
  ),
  customer_limit: z.number().optional().default(100).describe(
    "Maximum number of customers to retrieve for billing exposure assessment in the target jurisdiction.",
  ),
}).strict();

export type JurisdictionComplianceAssessmentParams = z.infer<typeof JurisdictionComplianceAssessmentInput>;

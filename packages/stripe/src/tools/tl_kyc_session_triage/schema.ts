import { z } from "zod";

export const KycSessionTriageInput = z.object({
  session_id: z.string().max(1024).describe(
    "The Stripe VerificationSession ID to triage (e.g., vs_xxx). Obtained from the KYC compliance review queue.",
  ),
  limit: z.number().optional().default(5).describe(
    "Maximum number of prior verification sessions to retrieve for the same customer when building history context.",
  ),
}).strict();

export type KycSessionTriageParams = z.infer<typeof KycSessionTriageInput>;

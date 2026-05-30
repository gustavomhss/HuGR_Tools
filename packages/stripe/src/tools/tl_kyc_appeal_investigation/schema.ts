import { z } from "zod";

export const KycAppealInvestigationInput = z.object({
  customer_id: z
    .string().max(1024)
    .describe("The Stripe Customer ID (cus_xxx) of the individual whose KYC appeal is under investigation"),
  session_id: z
    .string().max(1024)
    .describe("The failed VerificationSession ID (vs_xxx) that is the subject of the formal appeal"),
  history_limit: z
    .number()
    .optional()
    .default(10)
    .describe(
      "Maximum number of prior VerificationSessions to include in the history reconstruction timeline",
    ),
}).strict();

export type KycAppealInvestigationParams = z.infer<typeof KycAppealInvestigationInput>;

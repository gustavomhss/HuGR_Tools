import { z } from "zod";

export const Payment3dsDiagnosisInput = z.object({
  payment_intent_id: z
    .string().max(1024)
    .describe(
      "The ID of the PaymentIntent stuck in requires_action status to diagnose (e.g. pi_xxx)",
    ),
  sibling_limit: z
    .number()
    .optional()
    .default(10)
    .describe(
      "Maximum number of sibling stuck PaymentIntents to surface for context (same customer)",
    ),
}).strict();

export type Payment3dsDiagnosisParams = z.infer<typeof Payment3dsDiagnosisInput>;

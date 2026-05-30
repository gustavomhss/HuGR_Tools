import { z } from "zod";

export const PromotionCodeVerifierInput = z.object({
  coupon_id: z
    .string().max(1024)
    .describe(
      "The Stripe coupon ID to validate for campaign readiness (e.g., SUMMER2024)",
    ),
  subscription_id: z
    .string().max(1024)
    .nullable()
    .optional()
    .default(null)
    .describe(
      "Test subscription ID to verify that the discount has been correctly applied before launch",
    ),
  active_only: z
    .boolean()
    .optional()
    .default(false)
    .describe(
      "When true, lists only active promotion codes; when false, returns all codes including inactive ones",
    ),
}).strict();

export type PromotionCodeVerifierParams = z.infer<typeof PromotionCodeVerifierInput>;

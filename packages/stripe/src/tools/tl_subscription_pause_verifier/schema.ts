import { z } from "zod";

export const SubscriptionPauseVerifierInput = z.object({
  subscription_id: z
    .string().max(1024)
    .describe(
      "Stripe subscription ID (sub_xxx) to verify the pause state for on the live support call.",
    ),
}).strict();

export type SubscriptionPauseVerifierParams = z.infer<typeof SubscriptionPauseVerifierInput>;

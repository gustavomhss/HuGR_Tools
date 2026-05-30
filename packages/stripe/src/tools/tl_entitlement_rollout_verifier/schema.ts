import { z } from "zod";

export const EntitlementRolloutVerifierInput = z.object({
  product_id: z
    .string().max(1024)
    .describe(
      "Stripe product ID to verify entitlement propagation for (e.g., prod_xxx). Used to resolve the product and match subscriptions via items[].price.product.",
    ),
  feature_id: z
    .string().max(1024)
    .describe(
      "Stripe entitlement feature ID to inspect for propagation coverage (e.g., feat_xxx). Used to fetch feature metadata and filter active entitlements.",
    ),
  subscription_status: z
    .string().max(1024)
    .optional()
    .default("active")
    .describe(
      "Subscription status filter when building the expected entitlement recipient list. Accepted values: active, trialing, past_due.",
    ),
  limit: z
    .number()
    .optional()
    .default(100)
    .describe(
      "Maximum number of records to fetch per paginated API call for subscriptions and active entitlements.",
    ),
}).strict();

export type EntitlementRolloutVerifierParams = z.infer<typeof EntitlementRolloutVerifierInput>;

import { z } from "zod";

export const PlanConfigVerifierInput = z.object({
  product_id: z.string().max(1024).describe("The Stripe product ID (prod_xxx) of the plan product to verify configuration for"),
  price_id: z.string().max(1024).describe("The Stripe price ID (price_xxx) to verify as correctly linked and active for this product"),
  expected_feature_lookup_keys: z.array(z.string().max(100)).nullable().default(null).describe("Array of entitlement feature lookup_keys expected to be attached to this product. Used to verify completeness of feature attachment against a known list."),
  limit: z.number().default(10).describe("Maximum number of records to retrieve per list API call. Applies to product features and entitlement features list calls."),
}).strict();

export type PlanConfigVerifierParams = z.infer<typeof PlanConfigVerifierInput>;

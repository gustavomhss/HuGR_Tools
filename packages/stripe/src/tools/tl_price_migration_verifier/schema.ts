import { z } from "zod";

export const PriceMigrationVerifierInput = z.object({
  old_price_id: z.string().max(1024).describe("The Stripe Price ID that subscriptions migrated FROM (source price before migration)."),
  new_price_id: z.string().max(1024).describe("The Stripe Price ID that subscriptions migrated TO (target price after migration)."),
  limit: z.number().optional().default(20).describe("Maximum number of subscriptions to inspect per price bucket (old price and new price)."),
  invoice_sample_limit: z.number().optional().default(3).describe("Number of recent invoices to sample from the first migrated subscription for amount verification."),
}).strict();

export type PriceMigrationVerifierParams = z.infer<typeof PriceMigrationVerifierInput>;

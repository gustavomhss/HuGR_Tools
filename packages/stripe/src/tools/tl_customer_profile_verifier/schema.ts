import { z } from "zod";

export const CustomerProfileVerifierInput = z.object({
  customer_email: z
    .string().max(320)
    .describe("Email address of the customer whose profile needs verification"),
  customer_id: z
    .string().max(1024)
    .optional()
    .describe(
      "Stripe customer ID (cus_xxx) to fetch directly, bypassing the email lookup step when the ID is already known",
    ),
  limit: z
    .number()
    .optional()
    .default(5)
    .describe("Maximum number of customers to return from the email search (1–100)"),
}).strict();

export type CustomerProfileVerifierParams = z.infer<typeof CustomerProfileVerifierInput>;

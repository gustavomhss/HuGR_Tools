import { z } from "zod";

export const PaymentDeclineTriageInput = z.object({
  customer_email: z
    .string().max(320)
    .describe("Email address of the customer whose payment decline is being investigated"),
  lookback_days: z
    .number()
    .optional()
    .default(7)
    .describe("Number of days to look back when searching for checkout sessions"),
  session_id: z
    .string().max(1024)
    .optional()
    .describe(
      "Specific checkout session ID to investigate directly, bypassing session list lookup",
    ),
}).strict();

export type PaymentDeclineTriageParams = z.infer<typeof PaymentDeclineTriageInput>;

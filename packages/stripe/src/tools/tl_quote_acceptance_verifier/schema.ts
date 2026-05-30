import { z } from "zod";

export const QuoteAcceptanceVerifierInput = z.object({
  quote_id: z
    .string().max(1024)
    .describe("The Stripe ID of the quote to verify for acceptance readiness (e.g., qt_xxxxx)"),
}).strict();

export type QuoteAcceptanceVerifierParams = z.infer<typeof QuoteAcceptanceVerifierInput>;

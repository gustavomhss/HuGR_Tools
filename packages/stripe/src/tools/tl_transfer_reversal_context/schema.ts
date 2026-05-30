import { z } from "zod";

export const TransferReversalContextInput = z.object({
  transfer_id: z
    .string().max(1024)
    .describe("The ID of the Connect transfer to assess for reversal (e.g., tr_xxxxxxxxxxxxx)."),
  reversal_limit: z
    .number()
    .optional()
    .default(10)
    .describe(
      "Maximum number of existing reversals to retrieve from the transfer reversals sub-resource.",
    ),
}).strict();

export type TransferReversalContextParams = z.infer<typeof TransferReversalContextInput>;

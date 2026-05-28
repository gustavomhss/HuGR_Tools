import { z } from "zod";

export const DlqOverflowAlertInput = z.object({
  dlq_threshold: z.number().optional().describe("DLQ message count alert threshold (default: 10)"),
});

export type DlqOverflowAlertParams = z.infer<typeof DlqOverflowAlertInput>;

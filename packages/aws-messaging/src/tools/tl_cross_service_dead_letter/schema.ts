import { z } from "zod";

export const CrossServiceDeadLetterInput = z.object({
  dlq_name_pattern: z.string().max(4096).optional().describe("DLQ name pattern filter (default: dlq)"),
});

export type CrossServiceDeadLetterParams = z.infer<typeof CrossServiceDeadLetterInput>;

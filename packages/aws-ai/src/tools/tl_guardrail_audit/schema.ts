import { z } from "zod";
export const GuardrailAuditInput = z.object({
  limit: z.number().optional().default(20).describe("Max guardrails to return (default: 20)"),
});
export type GuardrailAuditParams = z.infer<typeof GuardrailAuditInput>;

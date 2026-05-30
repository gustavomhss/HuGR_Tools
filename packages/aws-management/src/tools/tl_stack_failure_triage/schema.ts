import { z } from "zod";

export const StackFailureTriageInput = z.object({
  stack_name: z.string().max(256).optional().describe("Specific stack name to triage (if omitted, finds all failed stacks)"),
  limit: z.number().optional().default(10).describe("Max failed stacks to inspect (default: 10)"),
});

export type StackFailureTriageParams = z.infer<typeof StackFailureTriageInput>;

import { z } from "zod";

export const EscalationResolverInput = z.object({
  incident_id: z
    .string().max(1024)
    .describe(
      "The PagerDuty ID of the active incident for which to resolve the escalation chain",
    ),
}).strict();

export type EscalationResolverParams = z.infer<typeof EscalationResolverInput>;

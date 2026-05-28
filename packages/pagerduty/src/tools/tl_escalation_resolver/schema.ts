import { z } from "zod";

export const EscalationResolverInput = z.object({
  incident_id: z
    .string()
    .describe(
      "The PagerDuty ID of the active incident for which to resolve the escalation chain",
    ),
});

export type EscalationResolverParams = z.infer<typeof EscalationResolverInput>;

import { z } from "zod";

export const ServiceOnboardingReadinessInput = z.object({
  team_id: z.string().describe(
    "The PagerDuty team ID used to filter escalation policies relevant to the new service's owning team."
  ),
  service_id: z.string().optional().describe(
    "The ID of an already-created service to run post-creation readiness verification (escalation assignment and alert grouping check). If omitted, tool runs in pre-creation context mode only."
  ),
  policy_query: z.string().optional().describe(
    "Search string to narrow the list of escalation policies by name, reducing noise when many policies exist for the team."
  ),
}).strict();

export type ServiceOnboardingReadinessParams = z.infer<typeof ServiceOnboardingReadinessInput>;

import { z } from "zod";

export const WebhookTeamScopeInput = z.object({
  team_name: z
    .string()
    .describe(
      "Name of the team to scope webhook subscriptions for. Used to resolve the team ID before querying existing subscriptions.",
    ),
  planned_delivery_url: z
    .string()
    .optional()
    .default("")
    .describe(
      "Planned webhook delivery URL to check whether a subscription to this endpoint already exists for the team. Used only in transformation for duplicate URL detection.",
    ),
}).strict();

export type WebhookTeamScopeParams = z.infer<typeof WebhookTeamScopeInput>;

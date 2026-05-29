import { z } from "zod";

export const WebhookRegistrationCheckInput = z.object({
  webhook_url: z
    .string()
    .describe(
      "The HTTP endpoint URL of the webhook to diagnose (e.g. https://api.example.com/hooks/vercel)",
    ),
  team_id: z
    .string()
    .optional()
    .describe(
      "Vercel team ID or slug to scope the webhook lookup. Defaults to personal account if omitted.",
    ),
}).strict();

export type WebhookRegistrationCheckParams = z.infer<typeof WebhookRegistrationCheckInput>;

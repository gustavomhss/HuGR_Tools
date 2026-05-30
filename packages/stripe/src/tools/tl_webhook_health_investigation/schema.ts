import { z } from "zod";

export const WebhookHealthInvestigationInput = z.object({
  webhook_endpoint_id: z
    .string().max(1024)
    .describe(
      "The ID of the webhook endpoint to investigate (Stripe prefix: we_). Used as the path parameter for the WebhookEndpoint GET_ONE call.",
    ),
  account_id: z
    .string().max(1024)
    .optional()
    .describe(
      "Connected account ID (Stripe prefix: acct_) to audit. Activates connected account audit mode: fetches Account context via GET_ONE. If omitted, the tool operates in platform account triage mode and skips the Account GET_ONE call.",
    ),
  time_range_hours: z
    .number()
    .optional()
    .default(24)
    .describe(
      "Number of hours to look back when listing recent events for delivery inspection. Translates to a created[gte] Unix timestamp filter on the Events LIST call.",
    ),
  event_limit: z
    .number()
    .optional()
    .default(20)
    .describe(
      "Maximum number of recent events to retrieve from the Events LIST call for delivery status inspection. Capped at Stripe API maximum of 100.",
    ),
}).strict();

export type WebhookHealthInvestigationParams = z.infer<typeof WebhookHealthInvestigationInput>;

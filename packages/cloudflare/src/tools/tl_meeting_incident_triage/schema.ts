import { z } from "zod";

export const MeetingIncidentTriageInput = z.object({
  account_id: z
    .string().max(1024)
    .describe("Cloudflare account ID required to scope all API requests for this meeting triage"),
  app_id: z
    .string().max(1024)
    .describe("RealtimeKit application ID under which the meeting is hosted and being triaged"),
  meeting_id: z
    .string().max(1024)
    .describe(
      "Unique identifier of the active meeting session experiencing participant disconnections",
    ),
  disconnected_participant_ids: z
    .array(z.string().max(100))
    .nullish()
    .describe(
      "List of participant IDs reported as disconnected from webhook events or real-time monitoring alerts",
    ),
}).strict();

export type MeetingIncidentTriageParams = z.infer<typeof MeetingIncidentTriageInput>;

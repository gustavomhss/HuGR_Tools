import { z } from "zod";

export const IncidentContextInput = z.object({
  incident_id: z
    .string().max(1024)
    .describe("PagerDuty incident ID (e.g., P1234AB) for which to assemble full context"),
  mode: z
    .string().max(256)
    .optional()
    .default("TRIAGE")
    .describe(
      "Context assembly mode: TRIAGE for rapid situational awareness, STATUS_UPDATE for communication drafting, POST_MORTEM for full timeline reconstruction",
    ),
  log_entry_limit: z
    .number()
    .optional()
    .default(50)
    .describe(
      "Maximum number of log entries to fetch for the incident timeline, applies primarily in POST_MORTEM mode",
    ),
  change_event_limit: z
    .number()
    .optional()
    .default(10)
    .describe("Maximum number of related change events to include in the context output"),
}).strict();

export type IncidentContextParams = z.infer<typeof IncidentContextInput>;

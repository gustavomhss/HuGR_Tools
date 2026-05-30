import { z } from "zod";

export const IncidentTriageInput = z.object({
  organization_slug: z
    .string().max(1024)
    .describe("The organization slug identifier used to scope all API calls (e.g., my-org)"),
  incident_id: z
    .string().max(1024)
    .optional()
    .describe(
      "Specific incident ID to triage directly; if omitted the most critical active incident is selected from the list",
    ),
  limit: z
    .number()
    .optional()
    .default(25)
    .describe(
      "Maximum number of active incidents to retrieve in the initial list query for context overview",
    ),
}).strict();

export type IncidentTriageParams = z.infer<typeof IncidentTriageInput>;

import { z } from "zod";

export const StatusPostReadyInput = z.object({
  incident_id: z.string().describe("The PagerDuty ID of the incident to build the status post context for"),
  status_page_id: z
    .string()
    .optional()
    .describe("The ID of the target status page; if omitted, all available pages are listed for selection"),
  mode: z
    .string()
    .optional()
    .default("initial_post")
    .describe("Operation mode: 'initial_post' for active incidents, 'postmortem' for resolved incident publication"),
}).strict();

export type StatusPostReadyParams = z.infer<typeof StatusPostReadyInput>;

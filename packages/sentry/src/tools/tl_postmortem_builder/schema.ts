import { z } from "zod";

export const PostmortemBuilderInput = z.object({
  organization_slug: z
    .string().max(1024)
    .describe("The Sentry organization slug or ID used to scope all API requests"),
  incident_id: z
    .string().max(1024)
    .describe("The numeric ID of the resolved Sentry incident to build a postmortem for"),
  include_system_activity: z
    .boolean()
    .optional()
    .default(false)
    .describe(
      "When true, includes system-generated activity entries (user: null) in addition to human responder actions in the timeline",
    ),
}).strict();

export type PostmortemBuilderParams = z.infer<typeof PostmortemBuilderInput>;

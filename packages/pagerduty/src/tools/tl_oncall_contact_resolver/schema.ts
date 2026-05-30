import { z } from "zod";

export const OncallContactResolverInput = z.object({
  query: z
    .string().max(4096)
    .describe(
      "Name or partial name of the escalation policy or owning service to resolve on-call contacts for. Used to search the escalation policy list.",
    ),
  mode: z
    .string().max(256)
    .optional()
    .default("INCIDENT")
    .describe(
      "Operation mode: INCIDENT for real-time on-call contact resolution, HANDOFF for pre-shift rotation verification.",
    ),
  since: z
    .string().max(1024)
    .optional()
    .describe(
      "Start of the time window for on-call resolution as ISO 8601 timestamp. Defaults to current time if omitted.",
    ),
  until: z
    .string().max(1024)
    .optional()
    .describe(
      "End of the time window for on-call resolution as ISO 8601 timestamp. Required for HANDOFF mode; defaults to since + 3600 seconds if omitted.",
    ),
}).strict();

export type OncallContactResolverParams = z.infer<typeof OncallContactResolverInput>;

import { z } from "zod";

export const AgentMemoryHygieneInput = z.object({
  mode: z
    .string().max(256)
    .describe(
      "Execution mode: MEMORY_QUALITY_AUDIT for account-wide memory staleness analysis, POST_INCIDENT_MEMORY_CORRECTION for per-incident memory relevance scoring and correction identification",
    ),
  incident_id: z
    .string().max(1024)
    .optional()
    .describe(
      "PagerDuty incident ID required when mode is POST_INCIDENT_MEMORY_CORRECTION; identifies the specific incident against which memories are evaluated for relevance and correction need",
    ),
  since: z
    .string().max(1024)
    .optional()
    .default("30d")
    .describe(
      "ISO 8601 UTC timestamp for the start of the resolved incident lookback window used to cross-reference memory content against recent incident evidence",
    ),
  until: z
    .string().max(1024)
    .optional()
    .describe(
      "ISO 8601 UTC timestamp for the end of the incident lookback window; defaults to current time if omitted",
    ),
  limit: z
    .number()
    .optional()
    .default(100)
    .describe(
      "Maximum number of SRE agent memory entries to retrieve per request (1-100); use 100 to maximize corpus coverage in a single page",
    ),
}).strict();

export type AgentMemoryHygieneParams = z.infer<typeof AgentMemoryHygieneInput>;

import { z } from "zod";

export const RelatedIncidentAuditInput = z.object({
  incident_id: z.string().max(1024).describe(
    "The ID of the primary incident to audit for ML-suggested related incident candidates.",
  ),
  since: z.string().max(1024).optional().describe(
    "ISO 8601 UTC timestamp defining the start of the log entry correlation window (e.g. 2024-01-01T00:00:00Z). Defaults to 2 hours before the primary incident's created_at.",
  ),
  until: z.string().max(1024).optional().describe(
    "ISO 8601 UTC timestamp defining the end of the log entry correlation window. Defaults to current time.",
  ),
  limit: z.number().optional().default(20).describe(
    "Maximum number of related incident candidates to analyze from the ML-suggested list.",
  ),
}).strict();

export type RelatedIncidentAuditParams = z.infer<typeof RelatedIncidentAuditInput>;

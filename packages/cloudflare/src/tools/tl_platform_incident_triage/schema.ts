import { z } from "zod";

export const PlatformIncidentTriageInput = z.object({
  account_id: z.string().max(1024).describe(
    "The Cloudflare account ID scoping all API requests for this incident investigation",
  ),
  primitive_type: z.string().max(1024).describe(
    "Type of the affected platform primitive: must be one of 'queue', 'd1', or 'workflow'",
  ),
  primitive_identifier: z.string().max(1024).describe(
    "Unique identifier for the affected primitive: queue_id for queues, database_id for D1 databases, or workflow_name for Workflows",
  ),
  symptom: z.string().max(1024).optional().describe(
    "Observed incident symptom to focus the triage diagnosis, e.g. 'dlq_overflow', 'latency_spike', or 'failure_rate'",
  ),
  worker_name: z.string().max(256).optional().describe(
    "Specific Worker script name to target for deployment correlation; if omitted, the first Worker in the blast radius is used",
  ),
}).strict();

export type PlatformIncidentTriageParams = z.infer<typeof PlatformIncidentTriageInput>;

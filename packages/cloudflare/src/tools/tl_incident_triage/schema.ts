import { z } from "zod";

export const IncidentTriageInput = z.object({
  zone_id: z.string().max(1024).describe(
    "Cloudflare Zone ID where the incident is occurring, used to scope all resource lookups",
  ),
  load_balancer_id: z.string().max(1024).optional().describe(
    "Specific load balancer ID from the alert notification to narrow triage focus to a single LB",
  ),
  incident_type: z.string().max(1024).optional().default("pool_failover").describe(
    "Type of incident to triage: pool_failover for origin health issues, traffic_surge for queue-based overload events",
  ),
  service_name: z.string().max(256).optional().describe(
    "Optional service or application name for additional context in the triage summary header",
  ),
}).strict();

export type IncidentTriageParams = z.infer<typeof IncidentTriageInput>;

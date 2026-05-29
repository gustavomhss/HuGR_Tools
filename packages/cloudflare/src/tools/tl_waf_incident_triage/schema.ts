import { z } from "zod";

export const WafIncidentTriageInput = z.object({
  zone_id: z.string().describe(
    "Cloudflare zone identifier (32-character hex) for the zone under active attack or emergency lockdown",
  ),
  incident_context: z.string().optional().describe(
    "Description of the active incident — attacking IP ranges, targeted endpoint paths, or attack pattern for context-aware output annotation",
  ),
}).strict();

export type WafIncidentTriageParams = z.infer<typeof WafIncidentTriageInput>;

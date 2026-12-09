import { z } from "zod";
import { projectRefSchema } from "../../schemas/common.js";
import { CorrelateInput } from "@hugr-datadog/shared/incident/protocol";

export const IncidentTriageInput = z.object({
  project_ref: projectRefSchema.describe(
    "Supabase project reference (ref) identifying the project under incident investigation",
  ),
  mode: z.enum(["api_error", "edge_function"]).optional().default("api_error").describe(
    "Investigation mode: 'api_error' for API error spike triage or 'edge_function' for edge function performance degradation (default: 'api_error')",
  ),
  time_window_minutes: z.number().optional().default(60).describe(
    "Lookback window in minutes for analytics data retrieval — controls iso_timestamp_start computed as now minus this many minutes (default: 60)",
  ),
  function_slug: z.string().max(1024).optional().describe(
    "Edge function slug to restrict investigation to in edge_function mode; if omitted all functions are analyzed",
  ),
  correlate: CorrelateInput.optional().describe(
    "Cross-system join: Cloudflare zone/host in front of the app and the Datadog service calling Supabase, plus $ rates for impact. Omit to run Supabase-only with an explicit confidence penalty.",
  ),
}).strict();

export type IncidentTriageParams = z.infer<typeof IncidentTriageInput>;

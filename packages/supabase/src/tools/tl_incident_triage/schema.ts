import { z } from "zod";

export const IncidentTriageInput = z.object({
  project_ref: z.string().describe(
    "Supabase project reference (ref) identifying the project under incident investigation",
  ),
  mode: z.string().optional().default("api_error").describe(
    "Investigation mode: 'api_error' for API error spike triage or 'edge_function' for edge function performance degradation (default: 'api_error')",
  ),
  time_window_minutes: z.number().optional().default(60).describe(
    "Lookback window in minutes for analytics data retrieval — controls iso_timestamp_start computed as now minus this many minutes (default: 60)",
  ),
  function_slug: z.string().optional().describe(
    "Edge function slug to restrict investigation to in edge_function mode; if omitted all functions are analyzed",
  ),
});

export type IncidentTriageParams = z.infer<typeof IncidentTriageInput>;

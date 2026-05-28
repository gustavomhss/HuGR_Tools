// Auto-generated meta (or humanized name fallback).
// One file per tool — feeds ToolModule.name + .description.

export const meta = {
  name: "supabase_incident_triage" as const,
  description: `URGENT ADAPTIVE observability tool for SRE on-call that correlates Supabase API analytics and edge function metrics to triage active incidents. Supports two investigation modes: 'api_error' for API error spike triage (correlates request error logs with deployed edge function state) and 'edge_function' for edge function performance degradation analysis (correlates function combined stats with deployment details). Analytics data has no server-side filtering — all correlation is performed client-side.`,
};

// Auto-generated meta (or humanized name fallback).
// One file per tool — feeds ToolModule.name + .description.

export const meta = {
  name: "supabase_connection_pool_diagnostics" as const,
  description: `Diagnose connection pool exhaustion for a Supabase project by correlating project health status with pgBouncer and pooler configuration. Classifies root cause as config limit misconfiguration (max_client_conn or default_pool_size too low) or application-side connection leak.`,
};

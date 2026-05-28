// Auto-generated meta (or humanized name fallback).
// One file per tool — feeds ToolModule.name + .description.

export const meta = {
  name: "supabase_auth_config_drift_check" as const,
  description: `Runs the standard post-deploy auth verification checklist: first confirms the auth service is healthy and operational after an infrastructure update, then reads the current AuthConfig to surface enabled providers, JWT settings, and security configuration for manual diff against the pre-deploy snapshot, and finally pulls audit logs from the deploy window to scan for unexpected configuration-change events or authentication failure spikes.`,
};

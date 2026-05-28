// Auto-generated meta (or humanized name fallback).
// One file per tool — feeds ToolModule.name + .description.

export const meta = {
  name: "supabase_ssl_policy_check" as const,
  description: `Retrieves the current SSL enforcement configuration for a project, confirming whether database connections require mandatory encryption or permit plaintext. Used to verify the pre-remediation compliance state before applying a fix, and to confirm mandatory enforcement is active after remediation — producing reproducible before/after snapshots for compliance ticket documentation.`,
};

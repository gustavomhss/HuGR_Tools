// Auto-generated meta (or humanized name fallback).
// One file per tool — feeds ToolModule.name + .description.

export const meta = {
  name: "supabase_jit_access_lifecycle" as const,
  description: `Read-only identity-to-access correlation tool for P1-incident JIT database access management. ADAPTIVE dual-mode: grant-prep verifies user identity and snapshots existing grants before an emergency access grant; revoke-prep classifies all active grants for post-incident revocation. Serves db_ops_lead. No write operations are performed.`,
};

// Auto-generated meta (or humanized name fallback).
// One file per tool — feeds ToolModule.name + .description.

export const meta = {
  name: "supabase_jwt_signing_key_audit" as const,
  description: `Supports both planned quarterly and emergency JWT signing key rotation workflows. In planned mode, audits the full key inventory against the 90-day rotation policy, retrieves the primary key for confirmation, establishes a pre-rotation auth health baseline, then verifies the post-rotation state shows the new key active and the old key decommissioned. In emergency mode, additionally pulls audit logs from the compromise window to detect forged token patterns before confirming the compromised key is fully removed from the inventory.`,
};

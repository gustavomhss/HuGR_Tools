// Auto-generated meta (or humanized name fallback).
// One file per tool — feeds ToolModule.name + .description.

export const meta = {
  name: "supabase_tpa_decommission_safety_check" as const,
  description: `Safety-critical pre-decommission validation tool for tpa_migration_engineer that confirms a specific Third-Party Auth (TPA) integration can be safely removed without breaking active authentication flows. Fetches the target TPA integration record, enumerates all remaining TPA integrations in the project to assess blast radius, and reads public auth service settings to determine whether alternative authentication paths remain active after removal. Produces a SAFE_TO_DECOMMISSION or UNSAFE verdict with a per-risk-factor breakdown covering: whether this is the last TPA integration, whether the integration is currently enabled and accepting authentications, and whether any alternative auth methods (email, phone, social OAuth) exist for users who may exclusively rely on TPA JWT passthrough.`,
};

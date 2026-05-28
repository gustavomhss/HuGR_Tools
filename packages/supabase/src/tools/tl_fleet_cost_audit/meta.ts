// Auto-generated meta (or humanized name fallback).
// One file per tool — feeds ToolModule.name + .description.

export const meta = {
  name: "supabase_fleet_cost_audit" as const,
  description: `Enumerates all organizations and their projects to build a fleet-wide cost optimization snapshot. In add-on audit mode, lists all billing add-ons per active project across all orgs to identify PITR, read replica, and compute over-provisioning candidates for quarterly right-sizing reporting. In idle classification mode, classifies organizations as dev/staging versus production and verifies individual project status to scope safe pausing candidates for end-of-month billing cycle cleanup.`,
};

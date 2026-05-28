// Auto-generated meta (or humanized name fallback).
// One file per tool — feeds ToolModule.name + .description.

export const meta = {
  name: "vercel_member_access_lifecycle" as const,
  description: `ADAPTIVE tool for vercel_platform_admin that verifies team membership and access group assignments for a given member during onboarding or offboarding. Covers two workflows: new_member_onboarding (confirm member is present in team and target access groups) and offboarding_access_revocation (confirm member has been fully removed from team and all access groups). Reduces 4+ manual API calls to a single invocation with a per-dimension pass/fail verdict.`,
};

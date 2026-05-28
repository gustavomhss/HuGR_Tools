// Auto-generated meta (or humanized name fallback).
// One file per tool — feeds ToolModule.name + .description.

export const meta = {
  name: "sentry_member_team_readiness" as const,
  description: `Checks whether a specific org member can be immediately added to a target team by producing a go/no-go provisioning verdict. Correlates Organization status, Member invite state and existing team assignments, and target Team details to surface blockers such as pending invitations or duplicate membership.`,
};

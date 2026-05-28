// Auto-generated meta (or humanized name fallback).
// One file per tool — feeds ToolModule.name + .description.

export const meta = {
  name: "pd_team_roster_sync_check" as const,
  description: `Audits team membership roster consistency across PagerDuty team members and schedule rotation layers for post-reorg sync verification. Detects ghost schedule layer entries — users in rotation layers but no longer on the team roster — and identifies official team members missing from any schedule layer, enabling engineering managers to align on-call coverage with the updated org structure.`,
};

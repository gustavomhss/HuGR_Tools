// Auto-generated meta (or humanized name fallback).
// One file per tool — feeds ToolModule.name + .description.

export const meta = {
  name: "sentry_team_migration_verifier" as const,
  description: `Supports a team split or re-org migration by providing both a pre-migration baseline and a post-migration verification. Before migration: retrieves the source team's full member list and memberCount, checks the org team inventory for name conflicts with the planned new team slugs, and cross-references all member records against the migration spreadsheet to detect unmapped members before any write operations begin. After migration: verifies that both new teams' rosters match the spreadsheet with correct counts, and confirms the original team has memberCount=0 or has been removed — providing a zero-dropped-membership guarantee.`,
};

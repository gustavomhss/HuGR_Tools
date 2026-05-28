// Auto-generated meta (or humanized name fallback).
// One file per tool — feeds ToolModule.name + .description.

export const meta = {
  name: "sentry_prevent_weekly_audit" as const,
  description: `Performs a batch org-wide sweep of Sentry Prevent repositories for the weekly security review. Buckets findings by severity, detects SLA breaches, identifies sync failures across all VCS owners, and produces a structured audit report covering 20–50 repositories.`,
};

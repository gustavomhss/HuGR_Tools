// Auto-generated meta (or humanized name fallback).
// One file per tool — feeds ToolModule.name + .description.

export const meta = {
  name: "sentry_external_link_governance" as const,
  description: `Audits external tracker linkage between Sentry issues and third-party tools (Jira, GitHub, Linear) by correlating Issue, ExternalIssue, and SentryApp entities. Surfaces unlinked high-priority issues, validates installed integrations, and produces a governance report for service owners and release QA analysts.`,
};

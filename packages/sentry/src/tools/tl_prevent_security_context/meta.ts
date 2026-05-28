// Auto-generated meta (or humanized name fallback).
// One file per tool — feeds ToolModule.name + .description.

export const meta = {
  name: "sentry_prevent_security_context" as const,
  description: `Surfaces security context for Sentry Prevent in two adaptive modes: (1) critical-finding mode — given a finding_id, resolves the specific leaked-secret finding with commit context, repository profile, and full blast-radius severity breakdown under a 30-minute SLA; (2) repository-onboarding mode — validates VCS integration health, enumerates repositories for a given owner, and retrieves per-repository scan status to confirm onboarding readiness.`,
};

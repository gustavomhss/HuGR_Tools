// Auto-generated meta (or humanized name fallback).
// One file per tool — feeds ToolModule.name + .description.

export const meta = {
  name: "sentry_identity_attribution_audit" as const,
  description: `Audit member identity coverage across external integrations. Computes the coverage delta between current Sentry members and the ExternalUser registry (proxied via Integration data) to surface offboarding cleanup targets and integration re-authentication repair candidates.`,
};

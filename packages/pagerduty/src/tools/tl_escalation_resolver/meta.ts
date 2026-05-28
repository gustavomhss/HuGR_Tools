// Auto-generated meta (or humanized name fallback).
// One file per tool — feeds ToolModule.name + .description.

export const meta = {
  name: "pd_escalation_resolver" as const,
  description: `Resolves the full escalation chain for an active incident by traversing the 4-hop sequential path: Incident → Service → EscalationPolicy → Team. Collapses 4 sequential PagerDuty API calls into a single invocation to surface on-call team details and escalation policy structure for incident commander responder escalation requests.`,
};

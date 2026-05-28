// Auto-generated meta (or humanized name fallback).
// One file per tool — feeds ToolModule.name + .description.

export const meta = {
  name: "sentry_alert_noise_audit" as const,
  description: `Correlates AlertRule and Incident data via client-side group-by to produce a ranked noise report identifying the most frequently firing alert rules. Surfaces incident frequency per rule, highlights silent (never-firing) rules, and enriches the top noisy rule with full trigger configuration. Serves platform observability engineers auditing noisy alerts and reliability leads reviewing weekly incident volume.`,
};

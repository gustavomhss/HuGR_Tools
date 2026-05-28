// Auto-generated meta (or humanized name fallback).
// One file per tool — feeds ToolModule.name + .description.

export const meta = {
  name: "pd_extension_health_diagnosis" as const,
  description: `Diagnoses health issues for a specific PagerDuty service extension. Performs a targeted deep-dive by listing service extensions, fetching full extension details, and cross-referencing vendor schema data to classify the root cause as auto-disable, schema deprecation, or misconfiguration. Triggered by P2-urgency outages involving service integrations.`,
};

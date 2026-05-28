// Auto-generated meta (or humanized name fallback).
// One file per tool — feeds ToolModule.name + .description.

export const meta = {
  name: "pd_agent_memory_hygiene" as const,
  description: `Audits the PagerDuty SRE agent memory corpus for staleness and post-incident correctness by cross-referencing memory entries against resolved incident evidence. Supports MEMORY_QUALITY_AUDIT mode for account-wide staleness analysis and POST_INCIDENT_MEMORY_CORRECTION mode for targeted per-incident memory relevance scoring and correction identification.`,
};

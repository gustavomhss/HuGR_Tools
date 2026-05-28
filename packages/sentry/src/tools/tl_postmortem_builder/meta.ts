// Auto-generated meta (or humanized name fallback).
// One file per tool — feeds ToolModule.name + .description.

export const meta = {
  name: "sentry_postmortem_builder" as const,
  description: `Reconstructs a structured postmortem timeline for a resolved Sentry incident. Fetches incident metadata and the human responder activity log in parallel, then enriches with the triggering AlertRule configuration. Outputs a timestamped responder action sequence for post-incident review.`,
};

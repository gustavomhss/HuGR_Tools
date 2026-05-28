// Auto-generated meta (or humanized name fallback).
// One file per tool — feeds ToolModule.name + .description.

export const meta = {
  name: "sentry_pre_deploy_baseline_snapshot" as const,
  description: `Captures a timestamped baseline of unresolved issues per project immediately before a deployment. Cross-references project slugs from the release manifest against Sentry to flag unknown projects, then records per-project issue counts for post-deploy comparison.`,
};

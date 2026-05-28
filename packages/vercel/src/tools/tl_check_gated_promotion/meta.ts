// Auto-generated meta (or humanized name fallback).
// One file per tool — feeds ToolModule.name + .description.

export const meta = {
  name: "vercel_check_gated_promotion" as const,
  description: `Assess deployment readiness for production promotion by correlating deployment state, CI gate check results, and production alias assignment. Operates in two ADAPTIVE modes: pre_promotion (go/no-go verdict for alias swap) and pipeline_unblock (identify and diagnose the blocking check). Serves frontend release engineers swapping production aliases and CI/CD platform engineers unblocking stuck pipelines.`,
};

// Auto-generated meta (or humanized name fallback).
// One file per tool — feeds ToolModule.name + .description.

export const meta = {
  name: "vercel_feature_flag_deployment_state" as const,
  description: `Correlates project-level feature flag configuration with live deployment runtime flag state to identify config-to-runtime drift. Supports rollout verification (confirming a new flag reached the deployment) and kill-switch confirmation (verifying a disabled flag has propagated to the deployment runtime).`,
};

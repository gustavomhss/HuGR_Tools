// Auto-generated meta (or humanized name fallback).
// One file per tool — feeds ToolModule.name + .description.

export const meta = {
  name: "supabase_edge_deploy_readiness" as const,
  description: `ADAPTIVE pre-deploy validation gate for Supabase Edge Functions. Validates function deployment status and secret availability across two modes: single-function check (when function_slug is provided) and project-wide sweep. Returns a go/no-go readiness verdict with per-function status breakdown before triggering deployments.`,
};

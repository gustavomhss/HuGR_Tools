// Auto-generated meta (or humanized name fallback).
// One file per tool — feeds ToolModule.name + .description.

export const meta = {
  name: "vercel_redirect_deployment_verify" as const,
  description: `Verifies bulk redirect deployment operations using a count-operate-verify pattern. In baseline mode, captures the current redirect count and samples existing entries as a pre-operation gate. In verify mode, computes the count delta against an expected value and issues an explicit go/no-go signal. Supports pre-launch deployment gates and post-rollback confirmation for URL migration workflows.`,
};

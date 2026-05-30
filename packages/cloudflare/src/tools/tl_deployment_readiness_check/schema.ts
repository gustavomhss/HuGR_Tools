import { z } from "zod";

export const DeploymentReadinessCheckInput = z.object({
  account_id: z.string().max(1024).describe(
    "Cloudflare account ID that owns all deployment resources being inspected",
  ),
  deployment_target: z.string().max(1024).describe(
    "Name of the Worker script, Pages project, or build trigger being deployed or verified",
  ),
  deployment_type: z.string().max(1024).describe(
    "Type of deployment to verify: binding_update (KV/D1/R2/Secrets bindings), durable_objects_setup (Durable Objects namespaces), or cicd_configuration (Pages and Build triggers)",
  ),
  expected_changes: z
    .array(z.record(z.string().max(100), z.unknown()))
    .optional()
    .describe(
      "List of expected configuration changes to validate against actual deployment state (each item: { entity, name, change_type: 'added' | 'removed' | 'changed' })",
    ),
  pre_snapshot: z
    .record(z.string().max(256), z.unknown())
    .optional()
    .describe(
      "Pre-deployment configuration snapshot from a prior run of this tool; if provided, generates a diff report comparing before and after deployment state",
    ),
}).strict();

export type DeploymentReadinessCheckParams = z.infer<typeof DeploymentReadinessCheckInput>;

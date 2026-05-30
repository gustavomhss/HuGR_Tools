import { z } from "zod";
import { projectRefSchema } from "../../schemas/common.js";

export const ProjectReadinessCheckInput = z.object({
  mode: z.enum(["project_provisioning", "branch_setup"]).describe(
    "Operation mode: 'project_provisioning' for new project pre-flight and health check, or 'branch_setup' for PR branch readiness validation",
  ),
  project_ref: projectRefSchema.describe(
    "Supabase project ref (short alphanumeric identifier). In project_provisioning mode: ref of the newly provisioned project to poll until ACTIVE. In branch_setup mode: ref of the production project to confirm ACTIVE before branch polling.",
  ),
  org_slug: z.string().max(1024).optional().describe(
    "Target organization slug to confirm the org exists and to scope the project naming conflict check. Required when mode is project_provisioning.",
  ),
  project_name: z.string().max(256).optional().describe(
    "Proposed project name to validate for naming conflicts within the target org. Required when mode is project_provisioning.",
  ),
  region: z.string().max(256).optional().describe(
    "Requested region identifier to validate against the list of available Supabase regions. Applicable when mode is project_provisioning.",
  ),
  branch_id: z.string().max(1024).optional().describe(
    "Branch ID or branch ref to poll for ACTIVE status and to fetch the schema diff for migration validation. Required when mode is branch_setup.",
  ),
  expected_migrations: z.array(z.string().max(100)).optional().describe(
    "List of expected migration name strings from the PR description to validate against the branch schema diff. Required when mode is branch_setup.",
  ),
}).strict();

export type ProjectReadinessCheckParams = z.infer<typeof ProjectReadinessCheckInput>;

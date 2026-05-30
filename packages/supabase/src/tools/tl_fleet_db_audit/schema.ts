import { z } from "zod";
import { projectRefSchema } from "../../schemas/common.js";

export const FleetDbAuditInput = z.object({
  project_refs: z
    .array(projectRefSchema).max(100)
    .optional()
    .describe(
      "List of project refs to restrict the audit to. If omitted or empty, all projects across all 37 workers are audited.",
    ),
  org_id: z
    .string().max(1024)
    .optional()
    .describe(
      "Organization ID used to filter projects. If omitted, projects across all organizations are included in the audit.",
    ),
}).strict();

export type FleetDbAuditParams = z.infer<typeof FleetDbAuditInput>;

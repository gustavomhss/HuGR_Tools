import { z } from "zod";

export const FleetCostAuditInput = z.object({
  mode: z.enum(["addon_audit", "idle_classification"]).describe(
    "Audit mode: 'addon_audit' for quarterly compute right-sizing (lists billing add-ons per active project to identify over-provisioning candidates), or 'idle_classification' for end-of-month project pausing (classifies projects by org environment type to scope pause candidates)",
  ),
  org_slugs: z.array(z.string().max(100)).optional().describe(
    "Limit the audit to specific organization slugs. If omitted, all organizations accessible to the API token are included in all 37 workers scan.",
  ),
  dev_staging_org_slugs: z.array(z.string().max(100)).optional().describe(
    "Pre-approved list of organization slugs classified as dev or staging environments. Used in idle_classification mode to identify which ACTIVE projects are eligible for pausing consideration and distinguish them from production orgs.",
  ),
}).strict();

export type FleetCostAuditParams = z.infer<typeof FleetCostAuditInput>;

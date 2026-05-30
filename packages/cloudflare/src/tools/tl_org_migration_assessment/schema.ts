import { z } from "zod";

export const OrgMigrationAssessmentInput = z.object({
  parent_organization_id: z.string().max(1024).describe(
    "ID of the source organization from which accounts will be migrated"
  ),
  subsidiary_account_ids: z.array(z.string().max(100)).describe(
    "Array of account IDs to be migrated to the target organization"
  ),
  target_tenant_id: z.string().max(1024).describe(
    "Tenant ID of the target organization for entitlement capacity and membership verification"
  ),
  target_organization_id: z.string().max(1024).optional().default("").describe(
    "ID of the destination organization for post-migration account and member access verification; if omitted, post-migration calls c5 and c7 are skipped"
  ),
  assessment_mode: z.enum(["pre", "post", "full"]).optional().default("pre").describe(
    "Phase of assessment to execute: 'pre' runs baseline capture only (c1-c4), 'post' runs verification calls only (c5-c7), 'full' runs all 7 calls for both phases"
  ),
}).strict();

export type OrgMigrationAssessmentParams = z.infer<typeof OrgMigrationAssessmentInput>;

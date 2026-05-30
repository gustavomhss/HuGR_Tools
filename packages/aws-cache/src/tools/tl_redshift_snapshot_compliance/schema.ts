import { z } from "zod";
export const RedshiftSnapshotComplianceInput = z.object({
  cluster_identifier: z.string().max(1024).optional().describe("Filter to specific cluster"),
  limit: z.number().optional().default(20).describe("Max snapshots (default: 20)"),
});
export type RedshiftSnapshotComplianceParams = z.infer<typeof RedshiftSnapshotComplianceInput>;

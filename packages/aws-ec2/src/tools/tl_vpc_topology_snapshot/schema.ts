import { z } from "zod";

export const VpcTopologySnapshotInput = z.object({
  vpc_id: z.string().max(1024).optional().describe("Specific VPC ID to inspect. If omitted, shows all VPCs."),
});

export type VpcTopologySnapshotParams = z.infer<typeof VpcTopologySnapshotInput>;

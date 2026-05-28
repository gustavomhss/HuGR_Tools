import { z } from "zod";

export const EmrInstanceFleetStatusInput = z.object({
  cluster_id: z.string().describe("EMR cluster ID (e.g., j-XXXXX)"),
});

export type EmrInstanceFleetStatusParams = z.infer<typeof EmrInstanceFleetStatusInput>;

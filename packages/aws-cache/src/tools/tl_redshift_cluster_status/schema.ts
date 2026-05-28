import { z } from "zod";
export const RedshiftClusterStatusInput = z.object({
  limit: z.number().optional().default(20).describe("Max clusters (default: 20)"),
});
export type RedshiftClusterStatusParams = z.infer<typeof RedshiftClusterStatusInput>;

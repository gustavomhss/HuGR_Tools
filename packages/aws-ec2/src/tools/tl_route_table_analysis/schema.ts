import { z } from "zod";

export const RouteTableAnalysisInput = z.object({
  vpc_id: z.string().max(1024).optional().describe("Filter route tables by VPC ID"),
});

export type RouteTableAnalysisParams = z.infer<typeof RouteTableAnalysisInput>;

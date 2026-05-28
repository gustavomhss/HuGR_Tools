import { z } from "zod";

export const EcsCapacityAuditInput = z.object({
  cluster: z.string().describe("ECS cluster name or ARN"),
});

export type EcsCapacityAuditParams = z.infer<typeof EcsCapacityAuditInput>;

import { z } from "zod";

export const EcsCapacityAuditInput = z.object({
  cluster: z.string().max(1024).describe("ECS cluster name or ARN"),
});

export type EcsCapacityAuditParams = z.infer<typeof EcsCapacityAuditInput>;

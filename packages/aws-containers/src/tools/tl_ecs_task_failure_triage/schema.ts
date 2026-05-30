import { z } from "zod";

export const EcsTaskFailureTriageInput = z.object({
  cluster: z.string().max(1024).describe("ECS cluster name or ARN"),
  service: z.string().max(1024).optional().describe("Service name to scope to (optional)"),
  limit: z.number().optional().default(20).describe("Max stopped tasks to inspect (default: 20)"),
});

export type EcsTaskFailureTriageParams = z.infer<typeof EcsTaskFailureTriageInput>;

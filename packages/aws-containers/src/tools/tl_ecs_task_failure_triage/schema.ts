import { z } from "zod";

export const EcsTaskFailureTriageInput = z.object({
  cluster: z.string().describe("ECS cluster name or ARN"),
  service: z.string().optional().describe("Service name to scope to (optional)"),
  limit: z.number().optional().default(20).describe("Max stopped tasks to inspect (default: 20)"),
});

export type EcsTaskFailureTriageParams = z.infer<typeof EcsTaskFailureTriageInput>;

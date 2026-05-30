import { z } from "zod";

export const EcsServiceHealthInput = z.object({
  cluster: z.string().max(1024).describe("ECS cluster name or ARN"),
  service: z.string().max(1024).optional().describe("Service name (optional — if omitted, shows all services)"),
});

export type EcsServiceHealthParams = z.infer<typeof EcsServiceHealthInput>;

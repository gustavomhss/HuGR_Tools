import { z } from "zod";

export const EcsServiceHealthInput = z.object({
  cluster: z.string().describe("ECS cluster name or ARN"),
  service: z.string().optional().describe("Service name (optional — if omitted, shows all services)"),
});

export type EcsServiceHealthParams = z.infer<typeof EcsServiceHealthInput>;

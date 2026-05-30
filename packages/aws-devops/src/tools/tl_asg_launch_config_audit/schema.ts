import { z } from "zod";

export const AsgLaunchConfigAuditInput = z.object({
  group_name: z.string().max(256).optional().describe("Auto Scaling group name filter"),
});

export type AsgLaunchConfigAuditParams = z.infer<typeof AsgLaunchConfigAuditInput>;

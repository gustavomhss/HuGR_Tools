import { z } from "zod";

export const InstanceHealthTriageInput = z.object({
  instance_id: z.string().max(1024).describe("EC2 instance ID (e.g., i-0123456789abcdef0)"),
});

export type InstanceHealthTriageParams = z.infer<typeof InstanceHealthTriageInput>;

import { z } from "zod";

export const AthenaWorkgroupUsageInput = z.object({
  limit: z.number().optional().default(50).describe("Max workgroups to return (default: 50)"),
});

export type AthenaWorkgroupUsageParams = z.infer<typeof AthenaWorkgroupUsageInput>;

import { z } from "zod";

export const AuditTrailHealthInput = z.object({
  trail_name: z.string().describe("CloudTrail trail name or ARN"),
});

export type AuditTrailHealthParams = z.infer<typeof AuditTrailHealthInput>;

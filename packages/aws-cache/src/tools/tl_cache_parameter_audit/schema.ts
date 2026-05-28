import { z } from "zod";
export const CacheParameterAuditInput = z.object({
  limit: z.number().optional().default(20).describe("Max parameter groups (default: 20)"),
});
export type CacheParameterAuditParams = z.infer<typeof CacheParameterAuditInput>;

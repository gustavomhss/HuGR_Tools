import { z } from "zod";

export const DbSecurityAuditInput = z.object({
  limit: z.number().optional().default(50).describe("Max instances to audit (default: 50)"),
});

export type DbSecurityAuditParams = z.infer<typeof DbSecurityAuditInput>;

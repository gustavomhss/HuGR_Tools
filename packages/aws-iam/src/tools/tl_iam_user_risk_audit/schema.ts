import { z } from "zod";

export const IamUserRiskAuditInput = z.object({
  limit: z.number().optional().default(50).describe("Max users to audit (default: 50)"),
});

export type IamUserRiskAuditParams = z.infer<typeof IamUserRiskAuditInput>;

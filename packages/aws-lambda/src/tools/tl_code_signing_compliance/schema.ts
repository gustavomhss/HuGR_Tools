import { z } from "zod";

export const CodeSigningComplianceInput = z.object({
  limit: z.number().optional().default(50).describe("Max configs to return (default: 50)"),
});

export type CodeSigningComplianceParams = z.infer<typeof CodeSigningComplianceInput>;

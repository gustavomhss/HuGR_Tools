import { z } from "zod";

export const LambdaSecurityPostureInput = z.object({
  limit: z.number().optional().default(50).describe("Max functions to audit (default: 50)"),
});

export type LambdaSecurityPostureParams = z.infer<typeof LambdaSecurityPostureInput>;

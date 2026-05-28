import { z } from "zod";
export const SecretsPolicyAnalyzerInput = z.object({ secret_id: z.string().describe("Secret name or ARN") });
export type SecretsPolicyAnalyzerParams = z.infer<typeof SecretsPolicyAnalyzerInput>;

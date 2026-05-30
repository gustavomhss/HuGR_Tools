import { z } from "zod";
export const SecretsPolicyAnalyzerInput = z.object({ secret_id: z.string().max(1024).describe("Secret name or ARN") });
export type SecretsPolicyAnalyzerParams = z.infer<typeof SecretsPolicyAnalyzerInput>;

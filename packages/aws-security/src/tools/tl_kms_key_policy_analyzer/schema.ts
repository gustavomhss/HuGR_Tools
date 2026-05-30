import { z } from "zod";
export const KmsKeyPolicyAnalyzerInput = z.object({ key_id: z.string().max(1024).describe("KMS key ID or ARN") });
export type KmsKeyPolicyAnalyzerParams = z.infer<typeof KmsKeyPolicyAnalyzerInput>;

import { z } from "zod";

export const BucketSecurityAuditInput = z.object({
  bucket: z.string().describe("S3 bucket name to audit"),
});

export type BucketSecurityAuditParams = z.infer<typeof BucketSecurityAuditInput>;

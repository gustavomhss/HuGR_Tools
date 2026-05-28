import { z } from "zod";

export const BucketPolicyInput = z.object({
  bucket: z.string().describe("S3 bucket name"),
});

export type BucketPolicyParams = z.infer<typeof BucketPolicyInput>;

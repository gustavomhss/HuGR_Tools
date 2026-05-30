import { z } from "zod";

export const BucketAclInput = z.object({
  bucket: z.string().max(1024).describe("S3 bucket name"),
});

export type BucketAclParams = z.infer<typeof BucketAclInput>;

import { z } from "zod";

export const BucketReplicationInput = z.object({
  bucket: z.string().max(1024).describe("S3 bucket name"),
});

export type BucketReplicationParams = z.infer<typeof BucketReplicationInput>;

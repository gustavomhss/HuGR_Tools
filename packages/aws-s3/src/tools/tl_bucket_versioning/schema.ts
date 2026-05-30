import { z } from "zod";

export const BucketVersioningInput = z.object({
  bucket: z.string().max(1024).describe("S3 bucket name"),
});

export type BucketVersioningParams = z.infer<typeof BucketVersioningInput>;

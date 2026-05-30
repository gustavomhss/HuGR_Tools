import { z } from "zod";

export const BucketTaggingInput = z.object({
  bucket: z.string().max(1024).describe("S3 bucket name"),
});

export type BucketTaggingParams = z.infer<typeof BucketTaggingInput>;

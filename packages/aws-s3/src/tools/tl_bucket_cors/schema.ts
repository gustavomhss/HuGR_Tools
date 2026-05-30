import { z } from "zod";

export const BucketCorsInput = z.object({
  bucket: z.string().max(1024).describe("S3 bucket name"),
});

export type BucketCorsParams = z.infer<typeof BucketCorsInput>;

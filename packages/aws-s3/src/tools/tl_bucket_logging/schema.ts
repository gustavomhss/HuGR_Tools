import { z } from "zod";

export const BucketLoggingInput = z.object({
  bucket: z.string().max(1024).describe("S3 bucket name"),
});

export type BucketLoggingParams = z.infer<typeof BucketLoggingInput>;

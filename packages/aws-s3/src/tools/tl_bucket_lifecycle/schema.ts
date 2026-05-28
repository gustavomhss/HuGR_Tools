import { z } from "zod";

export const BucketLifecycleInput = z.object({
  bucket: z.string().describe("S3 bucket name"),
});

export type BucketLifecycleParams = z.infer<typeof BucketLifecycleInput>;

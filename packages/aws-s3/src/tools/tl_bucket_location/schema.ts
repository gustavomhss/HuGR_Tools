import { z } from "zod";

export const BucketLocationInput = z.object({
  bucket: z.string().max(1024).describe("S3 bucket name"),
});

export type BucketLocationParams = z.infer<typeof BucketLocationInput>;

import { z } from "zod";

export const BucketWebsiteInput = z.object({
  bucket: z.string().describe("S3 bucket name"),
});

export type BucketWebsiteParams = z.infer<typeof BucketWebsiteInput>;

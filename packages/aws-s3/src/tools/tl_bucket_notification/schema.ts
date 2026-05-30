import { z } from "zod";

export const BucketNotificationInput = z.object({
  bucket: z.string().max(1024).describe("S3 bucket name"),
});

export type BucketNotificationParams = z.infer<typeof BucketNotificationInput>;

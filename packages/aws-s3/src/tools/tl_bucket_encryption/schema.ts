import { z } from "zod";

export const BucketEncryptionInput = z.object({
  bucket: z.string().describe("S3 bucket name"),
});

export type BucketEncryptionParams = z.infer<typeof BucketEncryptionInput>;

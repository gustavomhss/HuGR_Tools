import { z } from "zod";

export const PublicAccessBlockInput = z.object({
  bucket: z.string().max(1024).describe("S3 bucket name"),
});

export type PublicAccessBlockParams = z.infer<typeof PublicAccessBlockInput>;

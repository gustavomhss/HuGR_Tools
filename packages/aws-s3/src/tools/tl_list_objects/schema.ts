import { z } from "zod";

export const ListObjectsInput = z.object({
  bucket: z.string().describe("S3 bucket name"),
  prefix: z.string().optional().describe("Object key prefix filter"),
  max_keys: z.number().optional().default(100).describe("Max objects to return (default: 100)"),
});

export type ListObjectsParams = z.infer<typeof ListObjectsInput>;

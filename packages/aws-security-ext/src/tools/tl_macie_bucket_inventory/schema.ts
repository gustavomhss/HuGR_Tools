import { z } from "zod";
export const MacieBucketInventoryInput = z.object({ limit: z.number().optional().describe("Max buckets to return (default 50)"), sort_by: z.string().max(1024).optional().describe("Sort by: bucketName, classifiableObjectCount (default: bucketName)") });
export type MacieBucketInventoryParams = z.infer<typeof MacieBucketInventoryInput>;

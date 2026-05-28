import { z } from "zod";

export const ListBucketsInput = z.object({
  prefix_filter: z.string().optional().describe("Filter buckets by name prefix"),
});

export type ListBucketsParams = z.infer<typeof ListBucketsInput>;

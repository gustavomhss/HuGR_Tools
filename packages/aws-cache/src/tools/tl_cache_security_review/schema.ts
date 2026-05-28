import { z } from "zod";
export const CacheSecurityReviewInput = z.object({
  limit: z.number().optional().default(20).describe("Max clusters to review (default: 20)"),
});
export type CacheSecurityReviewParams = z.infer<typeof CacheSecurityReviewInput>;

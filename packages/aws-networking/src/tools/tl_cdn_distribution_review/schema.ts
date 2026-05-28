import { z } from "zod";

export const CdnDistributionReviewInput = z.object({
  max_items: z.number().optional().describe("Max distributions to return (default: 50)"),
});

export type CdnDistributionReviewParams = z.infer<typeof CdnDistributionReviewInput>;

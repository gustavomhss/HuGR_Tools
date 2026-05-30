import { z } from "zod";

export const CdnOriginShieldReviewInput = z.object({
  distribution_id: z.string().max(1024).describe("CloudFront distribution ID"),
});

export type CdnOriginShieldReviewParams = z.infer<typeof CdnOriginShieldReviewInput>;

import { z } from "zod";

export const CdnInvalidationTrackerInput = z.object({
  distribution_id: z.string().max(1024).describe("CloudFront distribution ID"),
});

export type CdnInvalidationTrackerParams = z.infer<typeof CdnInvalidationTrackerInput>;

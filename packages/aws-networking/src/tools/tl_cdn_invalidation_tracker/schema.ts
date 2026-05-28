import { z } from "zod";

export const CdnInvalidationTrackerInput = z.object({
  distribution_id: z.string().describe("CloudFront distribution ID"),
});

export type CdnInvalidationTrackerParams = z.infer<typeof CdnInvalidationTrackerInput>;

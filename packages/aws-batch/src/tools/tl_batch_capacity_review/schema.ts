import { z } from "zod";

export const BatchCapacityReviewInput = z.object({});

export type BatchCapacityReviewParams = z.infer<typeof BatchCapacityReviewInput>;

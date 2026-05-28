import { z } from "zod";

export const AccessKeyRotationCheckInput = z.object({
  limit: z.number().optional().default(50).describe("Max users to check (default: 50)"),
  max_age_days: z.number().optional().default(90).describe("Maximum acceptable key age in days (default: 90)"),
});

export type AccessKeyRotationCheckParams = z.infer<typeof AccessKeyRotationCheckInput>;

import { z } from "zod";

export const TrustedAdvisorChecksInput = z.object({
  language: z.string().max(1024).optional().default("en").describe("Language for check descriptions (default: en)"),
});

export type TrustedAdvisorChecksParams = z.infer<typeof TrustedAdvisorChecksInput>;

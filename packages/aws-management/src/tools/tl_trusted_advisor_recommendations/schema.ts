import { z } from "zod";

export const TrustedAdvisorRecommendationsInput = z.object({
  category: z.enum(["cost_optimizing", "security", "performance", "fault_tolerance", "service_limits"]).describe("Trusted Advisor category to get recommendations for"),
  language: z.string().max(1024).optional().default("en").describe("Language for check descriptions (default: en)"),
  limit: z.number().optional().default(10).describe("Max checks to return detailed results for (default: 10)"),
});

export type TrustedAdvisorRecommendationsParams = z.infer<typeof TrustedAdvisorRecommendationsInput>;

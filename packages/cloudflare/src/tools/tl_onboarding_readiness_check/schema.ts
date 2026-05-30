import { z } from "zod";

export const OnboardingReadinessCheckInput = z.object({
  account_id: z.string().max(1024).describe(
    "Cloudflare account ID to retrieve the complete IAM configuration for onboarding readiness assessment"
  ),
  per_page: z.number().optional().default(50).describe(
    "Number of results per page for paginated list endpoints (applies to roles, permission groups, resource groups, and members)"
  ),
}).strict();

export type OnboardingReadinessCheckParams = z.infer<typeof OnboardingReadinessCheckInput>;

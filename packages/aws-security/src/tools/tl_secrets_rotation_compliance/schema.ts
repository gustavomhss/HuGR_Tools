import { z } from "zod";
export const SecretsRotationComplianceInput = z.object({ max_age_days: z.number().optional().describe("Max acceptable rotation age in days (default 90)") });
export type SecretsRotationComplianceParams = z.infer<typeof SecretsRotationComplianceInput>;

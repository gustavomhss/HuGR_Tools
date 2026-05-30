import { z } from "zod";

export const TreasuryProvisioningCheckInput = z.object({
  account_id: z
    .string().max(1024)
    .describe(
      "The Stripe connected account ID to validate for Treasury FinancialAccount provisioning readiness",
    ),
}).strict();

export type TreasuryProvisioningCheckParams = z.infer<typeof TreasuryProvisioningCheckInput>;

import { z } from "zod";

export const AccountLimitsCheckInput = z.object({});

export type AccountLimitsCheckParams = z.infer<typeof AccountLimitsCheckInput>;

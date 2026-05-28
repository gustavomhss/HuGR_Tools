import { z } from "zod";
export const SecretsInventoryInput = z.object({ limit: z.number().optional().describe("Max secrets (default 50)") });
export type SecretsInventoryParams = z.infer<typeof SecretsInventoryInput>;

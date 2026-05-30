import { z } from "zod";

export const SecretInventoryInput = z.object({
  ref: z.string().max(256).describe(
    "The project reference identifier (short alphanumeric string) that scopes the secret lookup",
  ),
  secret_name: z.string().max(256).optional().describe(
    "Filter the inventory to a specific secret by exact case-sensitive name match, simulating single-secret lookup",
  ),
}).strict();

export type SecretInventoryParams = z.infer<typeof SecretInventoryInput>;

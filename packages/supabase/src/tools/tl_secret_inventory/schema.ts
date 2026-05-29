import { z } from "zod";

export const SecretInventoryInput = z.object({
  ref: z.string().describe(
    "The project reference identifier (short alphanumeric string) that scopes the secret lookup",
  ),
  secret_name: z.string().optional().describe(
    "Filter the inventory to a specific secret by exact case-sensitive name match, simulating single-secret lookup",
  ),
}).strict();

export type SecretInventoryParams = z.infer<typeof SecretInventoryInput>;

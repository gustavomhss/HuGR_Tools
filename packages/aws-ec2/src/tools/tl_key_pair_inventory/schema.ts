import { z } from "zod";

export const KeyPairInventoryInput = z.object({
  key_names: z.array(z.string().max(100)).optional().describe("Filter by specific key pair names"),
});

export type KeyPairInventoryParams = z.infer<typeof KeyPairInventoryInput>;

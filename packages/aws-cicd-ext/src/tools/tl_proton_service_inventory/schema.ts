import { z } from "zod";

export const ProtonServiceInventoryInput = z.object({
  service_name: z.string().max(256).optional().describe("Specific Proton service name (optional, lists all if omitted)"),
});

export type ProtonServiceInventoryParams = z.infer<typeof ProtonServiceInventoryInput>;

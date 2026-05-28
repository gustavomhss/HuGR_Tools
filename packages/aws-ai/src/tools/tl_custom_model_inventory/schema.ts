import { z } from "zod";
export const CustomModelInventoryInput = z.object({
  limit: z.number().optional().default(20).describe("Max models to return (default: 20)"),
});
export type CustomModelInventoryParams = z.infer<typeof CustomModelInventoryInput>;

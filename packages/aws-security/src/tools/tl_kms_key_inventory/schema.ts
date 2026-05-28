import { z } from "zod";
export const KmsKeyInventoryInput = z.object({ limit: z.number().optional().describe("Max keys to return (default 50)") });
export type KmsKeyInventoryParams = z.infer<typeof KmsKeyInventoryInput>;

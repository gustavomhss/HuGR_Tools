import { z } from "zod";

export const PolicyOverprivilegeScanInput = z.object({
  limit: z.number().optional().default(50).describe("Max policies to scan (default: 50)"),
  scope: z.enum(["Local", "All"]).optional().default("Local").describe("Policy scope to scan"),
});

export type PolicyOverprivilegeScanParams = z.infer<typeof PolicyOverprivilegeScanInput>;

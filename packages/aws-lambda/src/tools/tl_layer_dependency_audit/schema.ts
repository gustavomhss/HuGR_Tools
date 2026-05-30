import { z } from "zod";

export const LayerDependencyAuditInput = z.object({
  compatible_runtime: z.string().max(1024).optional().describe("Filter by compatible runtime (e.g., python3.12)"),
  compatible_architecture: z.string().max(1024).optional().describe("Filter by architecture (x86_64 or arm64)"),
  limit: z.number().optional().default(50).describe("Max layers to return (default: 50)"),
});

export type LayerDependencyAuditParams = z.infer<typeof LayerDependencyAuditInput>;

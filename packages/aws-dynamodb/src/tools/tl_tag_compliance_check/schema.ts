import { z } from "zod";

export const TagComplianceCheckInput = z.object({
  table_name: z.string().max(256).optional().describe("Specific table to check tags. If omitted, checks all tables."),
  required_tags: z.array(z.string().max(100)).optional().describe("Tag keys that must be present (e.g., ['env', 'team', 'cost-center'])"),
});

export type TagComplianceCheckParams = z.infer<typeof TagComplianceCheckInput>;

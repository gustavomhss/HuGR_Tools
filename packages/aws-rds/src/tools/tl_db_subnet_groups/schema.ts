import { z } from "zod";

export const DbSubnetGroupsInput = z.object({
  subnet_group_name: z.string().max(256).optional().describe("Specific subnet group name (omit for all)"),
});

export type DbSubnetGroupsParams = z.infer<typeof DbSubnetGroupsInput>;

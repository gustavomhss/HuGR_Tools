import { z } from "zod";

export const GlobalTableTopologyInput = z.object({
  table_name: z.string().max(256).optional().describe("Specific global table to inspect. If omitted, lists all global tables."),
});

export type GlobalTableTopologyParams = z.infer<typeof GlobalTableTopologyInput>;

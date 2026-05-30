import { z } from "zod";

export const DbEventLogInput = z.object({
  source_id: z.string().max(1024).optional().describe("Filter by source identifier (e.g., DB instance ID)"),
  source_type: z.enum(["db-instance", "db-cluster", "db-parameter-group", "db-security-group", "db-snapshot"]).optional().describe("Event source type"),
  duration_minutes: z.number().optional().default(1440).describe("Event window in minutes (default: 1440 = 24h)"),
  limit: z.number().optional().default(50).describe("Max events to return"),
});

export type DbEventLogParams = z.infer<typeof DbEventLogInput>;

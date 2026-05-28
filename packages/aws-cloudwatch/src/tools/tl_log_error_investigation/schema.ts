import { z } from "zod";

export const LogErrorInvestigationInput = z.object({
  log_group_name: z.string().describe("Log group name to investigate (e.g., /aws/lambda/my-func)"),
  error_pattern: z.string().optional().default("ERROR").describe("Error pattern to search (default: 'ERROR')"),
  hours: z.number().optional().default(1).describe("Lookback hours (default: 1)"),
  limit: z.number().optional().default(200).describe("Max events to analyze (default: 200)"),
});

export type LogErrorInvestigationParams = z.infer<typeof LogErrorInvestigationInput>;

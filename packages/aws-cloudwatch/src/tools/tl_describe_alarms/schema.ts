import { z } from "zod";

export const DescribeAlarmsInput = z.object({
  state_value: z.enum(["OK", "ALARM", "INSUFFICIENT_DATA"]).optional().describe("Filter by alarm state"),
  alarm_name_prefix: z.string().max(1024).optional().describe("Filter by alarm name prefix"),
  limit: z.number().optional().default(50).describe("Max alarms to return (default: 50)"),
});

export type DescribeAlarmsParams = z.infer<typeof DescribeAlarmsInput>;

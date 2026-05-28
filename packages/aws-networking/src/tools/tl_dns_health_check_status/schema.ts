import { z } from "zod";

export const DnsHealthCheckStatusInput = z.object({
  max_checks: z.number().optional().describe("Max health checks to return (default: 50)"),
});

export type DnsHealthCheckStatusParams = z.infer<typeof DnsHealthCheckStatusInput>;

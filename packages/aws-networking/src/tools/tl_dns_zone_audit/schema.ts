import { z } from "zod";

export const DnsZoneAuditInput = z.object({
  max_zones: z.number().optional().describe("Max zones to return (default: 50)"),
});

export type DnsZoneAuditParams = z.infer<typeof DnsZoneAuditInput>;

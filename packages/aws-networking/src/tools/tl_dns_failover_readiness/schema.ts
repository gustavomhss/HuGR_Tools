import { z } from "zod";

export const DnsFailoverReadinessInput = z.object({
  hosted_zone_id: z.string().describe("Hosted zone ID"),
});

export type DnsFailoverReadinessParams = z.infer<typeof DnsFailoverReadinessInput>;

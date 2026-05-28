import { z } from "zod";

export const Route53RecordDriftInput = z.object({
  hosted_zone_id: z.string().describe("Hosted zone ID to audit"),
});

export type Route53RecordDriftParams = z.infer<typeof Route53RecordDriftInput>;

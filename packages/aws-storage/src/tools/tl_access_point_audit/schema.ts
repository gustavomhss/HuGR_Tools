import { z } from "zod";

export const AccessPointAuditInput = z.object({
  file_system_id: z.string().optional(),
});

export type AccessPointAuditParams = z.infer<typeof AccessPointAuditInput>;

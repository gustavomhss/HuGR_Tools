import { z } from "zod";

export const AccessPointAuditInput = z.object({
  file_system_id: z.string().max(1024).optional(),
});

export type AccessPointAuditParams = z.infer<typeof AccessPointAuditInput>;

import { z } from "zod";

export const AccessPointAuditInput = z.object({
  file_system_id: z.string().max(1024).optional().describe("EFS file system ID (e.g. fs-0123456789abcdef0) to scope results; omit to list access points across all file systems"),
});

export type AccessPointAuditParams = z.infer<typeof AccessPointAuditInput>;

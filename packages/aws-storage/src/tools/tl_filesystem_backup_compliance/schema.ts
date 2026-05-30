import { z } from "zod";

export const FilesystemBackupComplianceInput = z.object({
  file_system_id: z.string().max(1024),
});

export type FilesystemBackupComplianceParams = z.infer<typeof FilesystemBackupComplianceInput>;

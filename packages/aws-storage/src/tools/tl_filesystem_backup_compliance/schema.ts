import { z } from "zod";

export const FilesystemBackupComplianceInput = z.object({
  file_system_id: z.string(),
});

export type FilesystemBackupComplianceParams = z.infer<typeof FilesystemBackupComplianceInput>;

import { z } from "zod";

export const FilesystemBackupComplianceInput = z.object({
  file_system_id: z.string().describe("EFS file system ID (e.g. fs-0123456789abcdef0) to check backup policy and compliance status"),
});

export type FilesystemBackupComplianceParams = z.infer<typeof FilesystemBackupComplianceInput>;

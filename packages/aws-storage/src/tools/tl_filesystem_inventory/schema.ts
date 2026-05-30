import { z } from "zod";

export const FilesystemInventoryInput = z.object({
  file_system_id: z.string().max(1024).optional().describe("EFS file system ID (e.g. fs-0123456789abcdef0) to retrieve a single filesystem; omit to list all file systems in the region"),
});

export type FilesystemInventoryParams = z.infer<typeof FilesystemInventoryInput>;

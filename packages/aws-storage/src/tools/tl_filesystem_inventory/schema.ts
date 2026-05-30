import { z } from "zod";

export const FilesystemInventoryInput = z.object({
  file_system_id: z.string().max(1024).optional(),
});

export type FilesystemInventoryParams = z.infer<typeof FilesystemInventoryInput>;

import { z } from "zod";

export const FilesystemInventoryInput = z.object({
  file_system_id: z.string().optional(),
});

export type FilesystemInventoryParams = z.infer<typeof FilesystemInventoryInput>;

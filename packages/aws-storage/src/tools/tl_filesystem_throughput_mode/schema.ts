import { z } from "zod";

export const FilesystemThroughputModeInput = z.object({
  file_system_id: z.string().max(1024).optional(),
});

export type FilesystemThroughputModeParams = z.infer<typeof FilesystemThroughputModeInput>;

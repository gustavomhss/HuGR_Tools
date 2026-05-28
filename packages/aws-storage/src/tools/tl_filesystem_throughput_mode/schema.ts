import { z } from "zod";

export const FilesystemThroughputModeInput = z.object({
  file_system_id: z.string().optional(),
});

export type FilesystemThroughputModeParams = z.infer<typeof FilesystemThroughputModeInput>;

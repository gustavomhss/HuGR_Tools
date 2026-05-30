import { z } from "zod";

export const FilesystemThroughputModeInput = z.object({
  file_system_id: z.string().max(1024).optional().describe("EFS file system ID (e.g. fs-0123456789abcdef0) to inspect throughput mode and provisioned throughput; omit to review all file systems"),
});

export type FilesystemThroughputModeParams = z.infer<typeof FilesystemThroughputModeInput>;

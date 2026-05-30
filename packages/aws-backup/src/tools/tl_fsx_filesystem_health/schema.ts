import { z } from "zod";

export const FsxFilesystemHealthInput = z.object({
  filesystem_id: z.string().max(1024).optional().describe("Specific FSx file system ID for deep inspection."),
  limit: z.number().optional().default(20).describe("Max file systems to return (default: 20)"),
});

export type FsxFilesystemHealthParams = z.infer<typeof FsxFilesystemHealthInput>;

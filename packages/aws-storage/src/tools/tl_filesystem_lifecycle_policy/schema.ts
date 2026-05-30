import { z } from "zod";

export const FilesystemLifecyclePolicyInput = z.object({
  file_system_id: z.string().max(1024),
});

export type FilesystemLifecyclePolicyParams = z.infer<typeof FilesystemLifecyclePolicyInput>;

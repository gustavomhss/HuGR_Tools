import { z } from "zod";

export const FilesystemLifecyclePolicyInput = z.object({
  file_system_id: z.string(),
});

export type FilesystemLifecyclePolicyParams = z.infer<typeof FilesystemLifecyclePolicyInput>;

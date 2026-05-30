import { z } from "zod";

export const FilesystemLifecyclePolicyInput = z.object({
  file_system_id: z.string().describe("EFS file system ID (e.g. fs-0123456789abcdef0) whose lifecycle policies (transition-to-IA, transition-to-primary) will be retrieved"),
});

export type FilesystemLifecyclePolicyParams = z.infer<typeof FilesystemLifecyclePolicyInput>;

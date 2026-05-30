import { z } from "zod";

export const MountTargetHealthInput = z.object({
  file_system_id: z.string().describe("EFS file system ID (e.g. fs-0123456789abcdef0) whose mount targets and their lifecycle state will be checked"),
});

export type MountTargetHealthParams = z.infer<typeof MountTargetHealthInput>;

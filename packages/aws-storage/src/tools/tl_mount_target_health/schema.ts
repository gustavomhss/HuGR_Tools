import { z } from "zod";

export const MountTargetHealthInput = z.object({
  file_system_id: z.string().max(1024),
});

export type MountTargetHealthParams = z.infer<typeof MountTargetHealthInput>;

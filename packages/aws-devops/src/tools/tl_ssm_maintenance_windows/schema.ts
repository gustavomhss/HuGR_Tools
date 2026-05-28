import { z } from "zod";

export const SsmMaintenanceWindowsInput = z.object({
});

export type SsmMaintenanceWindowsParams = z.infer<typeof SsmMaintenanceWindowsInput>;

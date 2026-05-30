import { z } from "zod";

export const RolePermissionBlastRadiusInput = z.object({
  role_name: z.string().max(256).describe("IAM role name to analyze"),
});

export type RolePermissionBlastRadiusParams = z.infer<typeof RolePermissionBlastRadiusInput>;

import { z } from "zod";

export const IamRoleDetailInput = z.object({
  role_name: z.string().max(256).describe("IAM role name to inspect"),
});

export type IamRoleDetailParams = z.infer<typeof IamRoleDetailInput>;

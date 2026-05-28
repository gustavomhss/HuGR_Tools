import { z } from "zod";

export const IamUserDetailInput = z.object({
  user_name: z.string().describe("IAM user name to inspect"),
});

export type IamUserDetailParams = z.infer<typeof IamUserDetailInput>;

import { z } from "zod";

export const MemberAccessProfileInput = z.object({
  organization_slug: z
    .string()
    .describe("The slug of the Sentry organization to scope the member access profile lookup"),
  member_email: z
    .string()
    .describe("Email address of the member to build the access profile for"),
}).strict();

export type MemberAccessProfileParams = z.infer<typeof MemberAccessProfileInput>;

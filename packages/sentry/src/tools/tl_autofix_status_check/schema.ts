import { z } from "zod";

export const AutofixStatusCheckInput = z.object({
  organization_slug: z.string().max(1024).describe("The slug of the Sentry organization that contains the issue to inspect"),
  issue_id: z.string().max(1024).describe("The numeric ID of the Sentry issue to check Autofix status for"),
}).strict();

export type AutofixStatusCheckParams = z.infer<typeof AutofixStatusCheckInput>;

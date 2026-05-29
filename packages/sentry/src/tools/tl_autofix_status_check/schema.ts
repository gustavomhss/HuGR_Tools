import { z } from "zod";

export const AutofixStatusCheckInput = z.object({
  organization_slug: z.string().describe("The slug of the Sentry organization that contains the issue to inspect"),
  issue_id: z.string().describe("The numeric ID of the Sentry issue to check Autofix status for"),
}).strict();

export type AutofixStatusCheckParams = z.infer<typeof AutofixStatusCheckInput>;

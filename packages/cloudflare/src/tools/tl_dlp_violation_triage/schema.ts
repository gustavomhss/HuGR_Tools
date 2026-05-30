import { z } from "zod";

export const DlpViolationTriageInput = z.object({
  account_id: z.string().max(1024).describe(
    "Cloudflare account ID used to scope all DLP, device, and gateway API calls",
  ),
  profile_id: z.string().max(1024).describe(
    "ID of the DLP profile reported in the violation alert to retrieve full entry and pattern configuration",
  ),
  user_email: z.string().max(320).nullable().default(null).describe(
    "Email of the user associated with the violation to filter enrolled devices for source attribution",
  ),
}).strict();

export type DlpViolationTriageParams = z.infer<typeof DlpViolationTriageInput>;

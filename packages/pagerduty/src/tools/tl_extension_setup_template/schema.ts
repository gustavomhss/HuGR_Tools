import { z } from "zod";

export const ExtensionSetupTemplateInput = z.object({
  vendor_name: z
    .string().max(256)
    .describe(
      "Name or substring of the vendor integration type to look up (e.g. 'Slack', 'Jira', 'ServiceNow').",
    ),
  reference_service_name: z
    .string().max(256)
    .describe(
      "Name of an existing service whose extension configurations will be used as setup templates for the new service.",
    ),
  target_service_name: z
    .string().max(256)
    .describe(
      "Name of the new service that will receive the extension setup. Must already exist in PagerDuty.",
    ),
  limit: z
    .number()
    .optional()
    .default(25)
    .describe(
      "Maximum number of extensions to retrieve from the reference service when listing extensions.",
    ),
}).strict();

export type ExtensionSetupTemplateParams = z.infer<typeof ExtensionSetupTemplateInput>;

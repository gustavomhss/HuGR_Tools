import { z } from "zod";

export const IntegrationAccessInventoryInput = z.object({
  team_id: z
    .string().max(1024)
    .describe(
      "The Vercel team ID to scope the integration access audit. All integrations and installations returned will be filtered to this team.",
    ),
  limit: z
    .number()
    .optional()
    .default(100)
    .describe(
      "Maximum number of records to retrieve per API call for pagination. Increase if the team has more than 100 integrations or installations.",
    ),
}).strict();

export type IntegrationAccessInventoryParams = z.infer<typeof IntegrationAccessInventoryInput>;

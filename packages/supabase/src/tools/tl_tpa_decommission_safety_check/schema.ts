import { z } from "zod";
import { projectRefSchema } from "../../schemas/common.js";

export const TpaDecommissionSafetyCheckInput = z.object({
  project_ref: projectRefSchema.describe(
    "The Supabase project reference string (e.g., 'abcdefghijklmnop') used to scope all project-level API calls. Found in the project URL or Supabase dashboard settings.",
  ),
  tpa_id: z
    .string().max(1024)
    .describe(
      "The unique identifier (UUID) of the Third-Party Auth integration to be decommissioned. Used to retrieve the specific integration record and to filter it out of the project's full TPA list when computing the remaining integration count.",
    ),
}).strict();

export type TpaDecommissionSafetyCheckParams = z.infer<typeof TpaDecommissionSafetyCheckInput>;

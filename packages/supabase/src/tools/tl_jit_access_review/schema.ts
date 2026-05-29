import { z } from "zod";
import { projectRefSchema } from "../../schemas/common.js";

export const JitAccessReviewInput = z.object({
  project_ref: projectRefSchema.describe(
    "The project reference identifier (ref) for which to audit JIT database access grants.",
  ),
}).strict();

export type JitAccessReviewParams = z.infer<typeof JitAccessReviewInput>;

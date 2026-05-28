import { z } from "zod";

export const JitAccessReviewInput = z.object({
  project_ref: z
    .string()
    .describe(
      "The project reference identifier (ref) for which to audit JIT database access grants.",
    ),
});

export type JitAccessReviewParams = z.infer<typeof JitAccessReviewInput>;

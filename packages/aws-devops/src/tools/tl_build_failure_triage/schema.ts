import { z } from "zod";

export const BuildFailureTriageInput = z.object({
  project_name: z.string().max(256).describe("CodeBuild project name"),
});

export type BuildFailureTriageParams = z.infer<typeof BuildFailureTriageInput>;

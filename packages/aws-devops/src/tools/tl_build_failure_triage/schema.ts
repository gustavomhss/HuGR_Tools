import { z } from "zod";

export const BuildFailureTriageInput = z.object({
  project_name: z.string().describe("CodeBuild project name"),
});

export type BuildFailureTriageParams = z.infer<typeof BuildFailureTriageInput>;

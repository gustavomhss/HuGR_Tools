import { z } from "zod";

export const EcrRepositoryOverviewInput = z.object({
  max_results: z.number().optional().describe("Max repositories to return (default: 50)"),
});

export type EcrRepositoryOverviewParams = z.infer<typeof EcrRepositoryOverviewInput>;

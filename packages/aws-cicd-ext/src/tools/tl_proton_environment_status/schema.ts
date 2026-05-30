import { z } from "zod";

export const ProtonEnvironmentStatusInput = z.object({
  environment_name: z.string().max(256).optional().describe("Specific Proton environment name (optional, lists all if omitted)"),
});

export type ProtonEnvironmentStatusParams = z.infer<typeof ProtonEnvironmentStatusInput>;

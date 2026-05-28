import { z } from "zod";

export const EcrLifecycleAuditInput = z.object({
  repository_name: z.string().describe("ECR repository name"),
});

export type EcrLifecycleAuditParams = z.infer<typeof EcrLifecycleAuditInput>;

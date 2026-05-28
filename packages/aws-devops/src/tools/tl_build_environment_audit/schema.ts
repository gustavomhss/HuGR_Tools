import { z } from "zod";

export const BuildEnvironmentAuditInput = z.object({
});

export type BuildEnvironmentAuditParams = z.infer<typeof BuildEnvironmentAuditInput>;

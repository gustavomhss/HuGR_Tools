import { z } from "zod";

export const GlueEtlFailureTriageInput = z.object({
  job_name: z.string().max(256).describe("Glue job name to investigate"),
  limit: z.number().optional().default(10).describe("Max failed runs to return (default: 10)"),
});

export type GlueEtlFailureTriageParams = z.infer<typeof GlueEtlFailureTriageInput>;

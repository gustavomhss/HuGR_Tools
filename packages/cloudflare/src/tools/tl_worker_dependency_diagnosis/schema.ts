import { z } from "zod";

export const WorkerDependencyDiagnosisInput = z.object({
  script_name: z.string().max(256).describe(
    "The name of the failing Worker script to diagnose (as registered in the Cloudflare account)"
  ),
  timeframe: z.string().max(1024).optional().default("1h").describe(
    "Time window for correlating errors with recent deployments (e.g. '1h', '6h', '24h'). Used to determine whether the latest deployment falls within the error onset window."
  ),
}).strict();

export type WorkerDependencyDiagnosisParams = z.infer<typeof WorkerDependencyDiagnosisInput>;

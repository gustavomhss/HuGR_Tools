import { z } from "zod";
import { projectRefSchema } from "../../schemas/common.js";

export const ConnectionPoolDiagnosticsInput = z.object({
  project_ref: projectRefSchema.describe(
    "The Supabase project reference identifier (e.g., abcdefghijkl) scoping all database configuration lookups.",
  ),
}).strict();

export type ConnectionPoolDiagnosticsParams = z.infer<typeof ConnectionPoolDiagnosticsInput>;

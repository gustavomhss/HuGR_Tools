import { z } from "zod";

export const ConnectionPoolDiagnosticsInput = z.object({
  project_ref: z
    .string()
    .describe(
      "The Supabase project reference identifier (e.g., abcdefghijkl) scoping all database configuration lookups.",
    ),
});

export type ConnectionPoolDiagnosticsParams = z.infer<typeof ConnectionPoolDiagnosticsInput>;

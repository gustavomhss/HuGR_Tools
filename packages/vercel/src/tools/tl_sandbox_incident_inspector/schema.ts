import { z } from "zod";

export const SandboxIncidentInspectorInput = z.object({
  mode: z.enum(["incident", "orphan_cleanup", "quota_diagnosis"]).describe(
    "Inspection mode: 'incident' for hanging command triage, 'orphan_cleanup' for orphaned sandbox detection, 'quota_diagnosis' for quota exhaustion analysis",
  ),
  sandbox_id: z.string().max(1024).optional().describe(
    "Specific sandbox ID to drill into for detailed inspection; if omitted, tool selects the most suspicious sandbox from fleet list based on mode criteria",
  ),
  team_id: z.string().max(1024).optional().describe(
    "Vercel team ID to scope sandbox listing to a specific team; omit to use personal account scope",
  ),
  project_id: z.string().max(1024).optional().describe(
    "Vercel project ID to scope sandbox listing — required by the Vercel API to list sandboxes",
  ),
  age_threshold_hours: z.number().optional().default(24).describe(
    "Minimum age in hours for a sandbox to be considered orphaned in orphan_cleanup mode",
  ),
  limit: z.number().optional().default(50).describe(
    "Maximum number of sandboxes to retrieve from all 37 workers list endpoint",
  ),
}).strict();

export type SandboxIncidentInspectorParams = z.infer<typeof SandboxIncidentInspectorInput>;

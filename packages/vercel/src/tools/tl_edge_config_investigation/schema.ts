import { z } from "zod";

export const EdgeConfigInvestigationInput = z.object({
  edge_config_id: z
    .string().max(1024)
    .describe(
      "The ID or slug of the Edge Config to investigate (e.g., 'ecfg_xxxx' or a slug name like 'my-edge-config')",
    ),
  mode: z
    .string().max(256)
    .optional()
    .default("rollback")
    .describe(
      "Investigation mode controlling output focus: 'rollback' for staleness check, 'propagation' for config drift detection, 'token_rotation' for access token audit guidance",
    ),
  team_id: z
    .string().max(1024)
    .optional()
    .describe(
      "Vercel team ID to scope all API requests to the correct team; required when the Edge Config is owned by a team account",
    ),
}).strict();

export type EdgeConfigInvestigationParams = z.infer<typeof EdgeConfigInvestigationInput>;

import { z } from "zod";

export const SnapshotRestoreValidatorInput = z.object({
  sandbox_id: z.string().describe("The ID of the sandbox to diagnose for snapshot restore failure"),
  team_id: z
    .string()
    .nullable()
    .optional()
    .describe(
      "Team ID to scope the request to a specific Vercel team; omit to use the personal account",
    ),
}).strict();

export type SnapshotRestoreValidatorParams = z.infer<typeof SnapshotRestoreValidatorInput>;

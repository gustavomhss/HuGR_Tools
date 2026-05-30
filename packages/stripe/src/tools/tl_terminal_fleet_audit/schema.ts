import { z } from "zod";

export const TerminalFleetAuditInput = z.object({
  location_id: z
    .string().max(1024)
    .describe(
      "ID of the Terminal location to audit for reader configuration compliance (e.g., tml_xxx). Used to retrieve all registered readers at this location.",
    ),
  corporate_config_id: z
    .string().max(1024)
    .describe(
      "ID of the corporate Terminal configuration that serves as the compliance baseline (e.g., tmc_xxx). Each reader's configuration field is validated against this ID.",
    ),
  location_name: z
    .string().max(256)
    .optional()
    .describe(
      "Display name of the new location to check for duplicate naming violations against the existing locations list. If omitted, only naming conventions are surfaced and duplicate detection is skipped.",
    ),
  limit: z
    .number()
    .optional()
    .default(100)
    .describe(
      "Maximum number of locations and readers to return per list API call (1-100). Defaults to 100 to capture all readers at the location.",
    ),
}).strict();

export type TerminalFleetAuditParams = z.infer<typeof TerminalFleetAuditInput>;

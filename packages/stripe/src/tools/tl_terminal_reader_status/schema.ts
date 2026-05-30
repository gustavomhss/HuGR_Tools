import { z } from "zod";

export const TerminalReaderStatusInput = z.object({
  reader_id: z.string().max(1024).describe(
    "The ID of the terminal reader to inspect for current status and offline duration (e.g., tmr_xxx)",
  ),
  location_id: z.string().max(1024).optional().describe(
    "Terminal location ID to filter the readers list for context on backup units at the same location. If omitted, derived automatically from the reader's location field.",
  ),
  status_filter: z.string().max(4096).optional().describe(
    "Filter the location readers list by status ('online' or 'offline') to quickly surface all offline or online units at the same location.",
  ),
  limit: z.number().optional().default(100).describe(
    "Maximum number of readers to return in the location context list (1-100). Defaults to 100 to show all readers at the location.",
  ),
}).strict();

export type TerminalReaderStatusParams = z.infer<typeof TerminalReaderStatusInput>;

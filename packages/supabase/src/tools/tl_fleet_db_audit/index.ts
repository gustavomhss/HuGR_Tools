import type { ToolModule } from "@hugr/kernel/tool";
import type { SupabaseProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { FleetDbAuditInput } from "./schema.js";
import { fleetDbAuditHandler } from "./handler.js";

export const tool: ToolModule<unknown, SupabaseProvider> = {
  name: meta.name,
  description: meta.description,
  schema: FleetDbAuditInput,
  handler: fleetDbAuditHandler as ToolModule<unknown, SupabaseProvider>["handler"],
};

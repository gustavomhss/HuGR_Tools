import type { ToolModule } from "@hugr/kernel/tool";
import type { SupabaseProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { FleetCostAuditInput } from "./schema.js";
import { fleetCostAuditHandler } from "./handler.js";

export const tool: ToolModule<unknown, SupabaseProvider> = {
  name: meta.name,
  description: meta.description,
  schema: FleetCostAuditInput,
  handler: fleetCostAuditHandler as ToolModule<unknown, SupabaseProvider>["handler"],
};

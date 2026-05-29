import type { ToolModule } from "@hugr/kernel/tool";
import type { RDSProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { DbMaintenanceForecastInput } from "./schema.js";
import { dbMaintenanceForecastHandler } from "./handler.js";

export const tool: ToolModule<unknown, RDSProvider> = {
  name: meta.name,
  description: meta.description,
  schema: DbMaintenanceForecastInput,
  handler: dbMaintenanceForecastHandler as ToolModule<unknown, RDSProvider>["handler"],
};

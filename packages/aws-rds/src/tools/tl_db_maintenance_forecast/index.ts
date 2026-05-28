import type { ToolModule } from "@hugr/kernel/tool";
import type { RDSClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { DbMaintenanceForecastInput } from "./schema.js";
import { dbMaintenanceForecastHandler } from "./handler.js";

export const tool: ToolModule<unknown, RDSClient> = {
  name: meta.name,
  description: meta.description,
  schema: DbMaintenanceForecastInput,
  handler: dbMaintenanceForecastHandler as ToolModule<unknown, RDSClient>["handler"],
};

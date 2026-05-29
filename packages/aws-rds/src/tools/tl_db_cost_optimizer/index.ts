import type { ToolModule } from "@hugr/kernel/tool";
import type { RDSProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { DbCostOptimizerInput } from "./schema.js";
import { dbCostOptimizerHandler } from "./handler.js";

export const tool: ToolModule<unknown, RDSProvider> = {
  name: meta.name,
  description: meta.description,
  schema: DbCostOptimizerInput,
  handler: dbCostOptimizerHandler as ToolModule<unknown, RDSProvider>["handler"],
};

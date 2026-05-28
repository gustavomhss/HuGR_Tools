import type { ToolModule } from "@hugr/kernel/tool";
import type { RDSClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { DbCostOptimizerInput } from "./schema.js";
import { dbCostOptimizerHandler } from "./handler.js";

export const tool: ToolModule<unknown, RDSClient> = {
  name: meta.name,
  description: meta.description,
  schema: DbCostOptimizerInput,
  handler: dbCostOptimizerHandler as ToolModule<unknown, RDSClient>["handler"],
};

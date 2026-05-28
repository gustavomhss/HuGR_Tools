import type { ToolModule } from "@hugr/kernel/tool";
import type { VercelClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { EdgeConfigInvestigationInput } from "./schema.js";
import { edgeConfigInvestigationHandler } from "./handler.js";

export const tool: ToolModule<unknown, VercelClient> = {
  name: meta.name,
  description: meta.description,
  schema: EdgeConfigInvestigationInput,
  handler: edgeConfigInvestigationHandler as ToolModule<unknown, VercelClient>["handler"],
};

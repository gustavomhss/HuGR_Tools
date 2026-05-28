import type { ToolModule } from "@hugr/kernel/tool";
import type { RDSClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { DbParameterGroupsInput } from "./schema.js";
import { dbParameterGroupsHandler } from "./handler.js";

export const tool: ToolModule<unknown, RDSClient> = {
  name: meta.name,
  description: meta.description,
  schema: DbParameterGroupsInput,
  handler: dbParameterGroupsHandler as ToolModule<unknown, RDSClient>["handler"],
};

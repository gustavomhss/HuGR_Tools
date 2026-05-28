import type { ToolModule } from "@hugr/kernel/tool";
import type { RDSClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { DbClusterTopologyInput } from "./schema.js";
import { dbClusterTopologyHandler } from "./handler.js";

export const tool: ToolModule<unknown, RDSClient> = {
  name: meta.name,
  description: meta.description,
  schema: DbClusterTopologyInput,
  handler: dbClusterTopologyHandler as ToolModule<unknown, RDSClient>["handler"],
};

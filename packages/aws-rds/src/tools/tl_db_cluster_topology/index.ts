import type { ToolModule } from "@hugr/kernel/tool";
import type { RDSProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { DbClusterTopologyInput } from "./schema.js";
import { dbClusterTopologyHandler } from "./handler.js";

export const tool: ToolModule<unknown, RDSProvider> = {
  name: meta.name,
  description: meta.description,
  schema: DbClusterTopologyInput,
  handler: dbClusterTopologyHandler as ToolModule<unknown, RDSProvider>["handler"],
};

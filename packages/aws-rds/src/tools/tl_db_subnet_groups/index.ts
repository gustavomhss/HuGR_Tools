import type { ToolModule } from "@hugr/kernel/tool";
import type { RDSProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { DbSubnetGroupsInput } from "./schema.js";
import { dbSubnetGroupsHandler } from "./handler.js";

export const tool: ToolModule<unknown, RDSProvider> = {
  name: meta.name,
  description: meta.description,
  schema: DbSubnetGroupsInput,
  handler: dbSubnetGroupsHandler as ToolModule<unknown, RDSProvider>["handler"],
};

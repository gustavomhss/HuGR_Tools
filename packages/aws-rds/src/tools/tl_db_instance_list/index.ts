import type { ToolModule } from "@hugr/kernel/tool";
import type { RDSClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { DbInstanceListInput } from "./schema.js";
import { dbInstanceListHandler } from "./handler.js";

export const tool: ToolModule<unknown, RDSClient> = {
  name: meta.name,
  description: meta.description,
  schema: DbInstanceListInput,
  handler: dbInstanceListHandler as ToolModule<unknown, RDSClient>["handler"],
};

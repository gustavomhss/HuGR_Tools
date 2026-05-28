import type { ToolModule } from "@hugr/kernel/tool";
import type { RDSClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { DbInstanceHealthInput } from "./schema.js";
import { dbInstanceHealthHandler } from "./handler.js";

export const tool: ToolModule<unknown, RDSClient> = {
  name: meta.name,
  description: meta.description,
  schema: DbInstanceHealthInput,
  handler: dbInstanceHealthHandler as ToolModule<unknown, RDSClient>["handler"],
};

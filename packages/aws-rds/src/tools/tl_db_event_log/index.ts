import type { ToolModule } from "@hugr/kernel/tool";
import type { RDSClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { DbEventLogInput } from "./schema.js";
import { dbEventLogHandler } from "./handler.js";

export const tool: ToolModule<unknown, RDSClient> = {
  name: meta.name,
  description: meta.description,
  schema: DbEventLogInput,
  handler: dbEventLogHandler as ToolModule<unknown, RDSClient>["handler"],
};

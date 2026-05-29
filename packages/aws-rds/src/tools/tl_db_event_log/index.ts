import type { ToolModule } from "@hugr/kernel/tool";
import type { RDSProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { DbEventLogInput } from "./schema.js";
import { dbEventLogHandler } from "./handler.js";

export const tool: ToolModule<unknown, RDSProvider> = {
  name: meta.name,
  description: meta.description,
  schema: DbEventLogInput,
  handler: dbEventLogHandler as ToolModule<unknown, RDSProvider>["handler"],
};

import type { ToolModule } from "@hugr/kernel/tool";
import type { RDSClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { DbLogFilesInput } from "./schema.js";
import { dbLogFilesHandler } from "./handler.js";

export const tool: ToolModule<unknown, RDSClient> = {
  name: meta.name,
  description: meta.description,
  schema: DbLogFilesInput,
  handler: dbLogFilesHandler as ToolModule<unknown, RDSClient>["handler"],
};

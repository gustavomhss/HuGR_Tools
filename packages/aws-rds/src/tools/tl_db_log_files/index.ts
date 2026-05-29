import type { ToolModule } from "@hugr/kernel/tool";
import type { RDSProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { DbLogFilesInput } from "./schema.js";
import { dbLogFilesHandler } from "./handler.js";

export const tool: ToolModule<unknown, RDSProvider> = {
  name: meta.name,
  description: meta.description,
  schema: DbLogFilesInput,
  handler: dbLogFilesHandler as ToolModule<unknown, RDSProvider>["handler"],
};

import type { ToolModule } from "@hugr/kernel/tool";
import type { RDSProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { DbSnapshotInventoryInput } from "./schema.js";
import { dbSnapshotInventoryHandler } from "./handler.js";

export const tool: ToolModule<unknown, RDSProvider> = {
  name: meta.name,
  description: meta.description,
  schema: DbSnapshotInventoryInput,
  handler: dbSnapshotInventoryHandler as ToolModule<unknown, RDSProvider>["handler"],
};

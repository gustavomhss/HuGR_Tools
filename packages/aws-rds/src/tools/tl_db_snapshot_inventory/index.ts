import type { ToolModule } from "@hugr/kernel/tool";
import type { RDSClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { DbSnapshotInventoryInput } from "./schema.js";
import { dbSnapshotInventoryHandler } from "./handler.js";

export const tool: ToolModule<unknown, RDSClient> = {
  name: meta.name,
  description: meta.description,
  schema: DbSnapshotInventoryInput,
  handler: dbSnapshotInventoryHandler as ToolModule<unknown, RDSClient>["handler"],
};

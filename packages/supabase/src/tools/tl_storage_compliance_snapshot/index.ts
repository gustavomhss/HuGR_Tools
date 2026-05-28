import type { ToolModule } from "@hugr/kernel/tool";
import type { SupabaseProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { StorageComplianceSnapshotInput } from "./schema.js";
import { storageComplianceSnapshotHandler } from "./handler.js";

export const tool: ToolModule<unknown, SupabaseProvider> = {
  name: meta.name,
  description: meta.description,
  schema: StorageComplianceSnapshotInput,
  handler: storageComplianceSnapshotHandler as ToolModule<unknown, SupabaseProvider>["handler"],
};

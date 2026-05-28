import type { ToolModule } from "@hugr/kernel/tool";
import type { SupabaseProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { AccessPostureSnapshotInput } from "./schema.js";
import { accessPostureSnapshotHandler } from "./handler.js";

export const tool: ToolModule<unknown, SupabaseProvider> = {
  name: meta.name,
  description: meta.description,
  schema: AccessPostureSnapshotInput,
  handler: accessPostureSnapshotHandler as ToolModule<unknown, SupabaseProvider>["handler"],
};

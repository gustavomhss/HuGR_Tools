import type { ToolModule } from "@hugr/kernel/tool";
import type { VercelClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { CanaryHealthSnapshotInput } from "./schema.js";
import { canaryHealthSnapshotHandler } from "./handler.js";

export const tool: ToolModule<unknown, VercelClient> = {
  name: meta.name,
  description: meta.description,
  schema: CanaryHealthSnapshotInput,
  handler: canaryHealthSnapshotHandler as ToolModule<unknown, VercelClient>["handler"],
};

import type { ToolModule } from "@hugr/kernel/tool";
import type { SentryClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { PreDeployBaselineSnapshotInput } from "./schema.js";
import { preDeployBaselineSnapshotHandler } from "./handler.js";

export const tool: ToolModule<unknown, SentryClient> = {
  name: meta.name,
  description: meta.description,
  schema: PreDeployBaselineSnapshotInput,
  handler: preDeployBaselineSnapshotHandler as ToolModule<unknown, SentryClient>["handler"],
};

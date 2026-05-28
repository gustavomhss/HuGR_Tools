import type { ToolModule } from "@hugr/kernel/tool";
import type { VercelClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { SnapshotRestoreValidatorInput } from "./schema.js";
import { snapshotRestoreValidatorHandler } from "./handler.js";

export const tool: ToolModule<unknown, VercelClient> = {
  name: meta.name,
  description: meta.description,
  schema: SnapshotRestoreValidatorInput,
  handler: snapshotRestoreValidatorHandler as ToolModule<unknown, VercelClient>["handler"],
};

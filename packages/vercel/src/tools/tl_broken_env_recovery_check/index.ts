import type { ToolModule } from "@hugr/kernel/tool";
import type { VercelClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { BrokenEnvRecoveryCheckInput } from "./schema.js";
import { brokenEnvRecoveryCheckHandler } from "./handler.js";

export const tool: ToolModule<unknown, VercelClient> = {
  name: meta.name,
  description: meta.description,
  schema: BrokenEnvRecoveryCheckInput,
  handler: brokenEnvRecoveryCheckHandler as ToolModule<unknown, VercelClient>["handler"],
};

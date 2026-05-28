import type { ToolModule } from "@hugr/kernel/tool";
import type { SentryClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { MonitorEnvCoverageInput } from "./schema.js";
import { monitorEnvCoverageHandler } from "./handler.js";

export const tool: ToolModule<unknown, SentryClient> = {
  name: meta.name,
  description: meta.description,
  schema: MonitorEnvCoverageInput,
  handler: monitorEnvCoverageHandler as ToolModule<unknown, SentryClient>["handler"],
};

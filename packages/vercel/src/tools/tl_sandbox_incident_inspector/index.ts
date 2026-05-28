import type { ToolModule } from "@hugr/kernel/tool";
import type { VercelClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { SandboxIncidentInspectorInput } from "./schema.js";
import { sandboxIncidentInspectorHandler } from "./handler.js";

export const tool: ToolModule<unknown, VercelClient> = {
  name: meta.name,
  description: meta.description,
  schema: SandboxIncidentInspectorInput,
  handler: sandboxIncidentInspectorHandler as ToolModule<unknown, VercelClient>["handler"],
};

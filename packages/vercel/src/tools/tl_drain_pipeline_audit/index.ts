import type { ToolModule } from "@hugr/kernel/tool";
import type { VercelClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { DrainPipelineAuditInput } from "./schema.js";
import { drainPipelineAuditHandler } from "./handler.js";

export const tool: ToolModule<unknown, VercelClient> = {
  name: meta.name,
  description: meta.description,
  schema: DrainPipelineAuditInput,
  handler: drainPipelineAuditHandler as ToolModule<unknown, VercelClient>["handler"],
};

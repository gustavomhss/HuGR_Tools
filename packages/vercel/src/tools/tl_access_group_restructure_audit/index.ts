import type { ToolModule } from "@hugr/kernel/tool";
import type { VercelClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { AccessGroupRestructureAuditInput } from "./schema.js";
import { accessGroupRestructureAuditHandler } from "./handler.js";

export const tool: ToolModule<unknown, VercelClient> = {
  name: meta.name,
  description: meta.description,
  schema: AccessGroupRestructureAuditInput,
  handler: accessGroupRestructureAuditHandler as ToolModule<unknown, VercelClient>["handler"],
};

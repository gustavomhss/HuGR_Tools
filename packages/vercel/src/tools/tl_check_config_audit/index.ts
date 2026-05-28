import type { ToolModule } from "@hugr/kernel/tool";
import type { VercelClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { CheckConfigAuditInput } from "./schema.js";
import { checkConfigAuditHandler } from "./handler.js";

export const tool: ToolModule<unknown, VercelClient> = {
  name: meta.name,
  description: meta.description,
  schema: CheckConfigAuditInput,
  handler: checkConfigAuditHandler as ToolModule<unknown, VercelClient>["handler"],
};

import type { ToolModule } from "@hugr/kernel/tool";
import type { VercelClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { AccessPermissionsAuditInput } from "./schema.js";
import { accessPermissionsAuditHandler } from "./handler.js";

export const tool: ToolModule<unknown, VercelClient> = {
  name: meta.name,
  description: meta.description,
  schema: AccessPermissionsAuditInput,
  handler: accessPermissionsAuditHandler as ToolModule<unknown, VercelClient>["handler"],
};

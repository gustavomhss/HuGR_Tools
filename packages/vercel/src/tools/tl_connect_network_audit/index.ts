import type { ToolModule } from "@hugr/kernel/tool";
import type { VercelClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { ConnectNetworkAuditInput } from "./schema.js";
import { connectNetworkAuditHandler } from "./handler.js";

export const tool: ToolModule<unknown, VercelClient> = {
  name: meta.name,
  description: meta.description,
  schema: ConnectNetworkAuditInput,
  handler: connectNetworkAuditHandler as ToolModule<unknown, VercelClient>["handler"],
};

import type { ToolModule } from "@hugr/kernel/tool";
import type { VercelClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { ConnectNetworkProvisioningCheckInput } from "./schema.js";
import { connectNetworkProvisioningCheckHandler } from "./handler.js";

export const tool: ToolModule<unknown, VercelClient> = {
  name: meta.name,
  description: meta.description,
  schema: ConnectNetworkProvisioningCheckInput,
  handler: connectNetworkProvisioningCheckHandler as ToolModule<unknown, VercelClient>["handler"],
};

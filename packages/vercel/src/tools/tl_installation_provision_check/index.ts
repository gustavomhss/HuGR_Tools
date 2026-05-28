import type { ToolModule } from "@hugr/kernel/tool";
import type { VercelClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { InstallationProvisionCheckInput } from "./schema.js";
import { installationProvisionCheckHandler } from "./handler.js";

export const tool: ToolModule<unknown, VercelClient> = {
  name: meta.name,
  description: meta.description,
  schema: InstallationProvisionCheckInput,
  handler: installationProvisionCheckHandler as ToolModule<unknown, VercelClient>["handler"],
};

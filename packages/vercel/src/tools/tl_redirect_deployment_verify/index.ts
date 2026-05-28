import type { ToolModule } from "@hugr/kernel/tool";
import type { VercelClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { RedirectDeploymentVerifyInput } from "./schema.js";
import { redirectDeploymentVerifyHandler } from "./handler.js";

export const tool: ToolModule<unknown, VercelClient> = {
  name: meta.name,
  description: meta.description,
  schema: RedirectDeploymentVerifyInput,
  handler: redirectDeploymentVerifyHandler as ToolModule<unknown, VercelClient>["handler"],
};

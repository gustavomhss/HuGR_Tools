import type { ToolModule } from "@hugr/kernel/tool";
import type { VercelClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { FeatureFlagDeploymentStateInput } from "./schema.js";
import { featureFlagDeploymentStateHandler } from "./handler.js";

export const tool: ToolModule<unknown, VercelClient> = {
  name: meta.name,
  description: meta.description,
  schema: FeatureFlagDeploymentStateInput,
  handler: featureFlagDeploymentStateHandler as ToolModule<unknown, VercelClient>["handler"],
};

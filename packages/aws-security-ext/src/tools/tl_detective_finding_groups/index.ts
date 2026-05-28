import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsSecurityExtProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { DetectiveFindingGroupsInput } from "./schema.js";
import { detectiveFindingGroupsHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsSecurityExtProvider> = {
  name: meta.name,
  description: meta.description,
  schema: DetectiveFindingGroupsInput,
  handler: detectiveFindingGroupsHandler as ToolModule<unknown, AwsSecurityExtProvider>["handler"],
};

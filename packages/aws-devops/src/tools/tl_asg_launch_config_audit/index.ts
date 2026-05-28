import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsDevopsProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { AsgLaunchConfigAuditInput } from "./schema.js";
import { asgLaunchConfigAuditHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsDevopsProvider> = {
  name: meta.name,
  description: meta.description,
  schema: AsgLaunchConfigAuditInput,
  handler: asgLaunchConfigAuditHandler as ToolModule<unknown, AwsDevopsProvider>["handler"],
};

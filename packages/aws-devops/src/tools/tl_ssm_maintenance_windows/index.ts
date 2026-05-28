import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsDevopsProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { SsmMaintenanceWindowsInput } from "./schema.js";
import { ssmMaintenanceWindowsHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsDevopsProvider> = {
  name: meta.name,
  description: meta.description,
  schema: SsmMaintenanceWindowsInput,
  handler: ssmMaintenanceWindowsHandler as ToolModule<unknown, AwsDevopsProvider>["handler"],
};

import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsSecurityProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { ThreatDetectionDashboardInput } from "./schema.js";
import { threatDetectionDashboardHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsSecurityProvider> = {
  name: meta.name,
  description: meta.description,
  schema: ThreatDetectionDashboardInput,
  handler: threatDetectionDashboardHandler as ToolModule<unknown, AwsSecurityProvider>["handler"],
};

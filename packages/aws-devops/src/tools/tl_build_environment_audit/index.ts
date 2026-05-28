import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsDevopsProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { BuildEnvironmentAuditInput } from "./schema.js";
import { buildEnvironmentAuditHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsDevopsProvider> = {
  name: meta.name,
  description: meta.description,
  schema: BuildEnvironmentAuditInput,
  handler: buildEnvironmentAuditHandler as ToolModule<unknown, AwsDevopsProvider>["handler"],
};

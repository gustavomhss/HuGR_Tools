import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsAuditProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { ConfigDriftDetectorInput } from "./schema.js";
import { configDriftDetectorHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsAuditProvider> = {
  name: meta.name,
  description: meta.description,
  schema: ConfigDriftDetectorInput,
  handler: configDriftDetectorHandler as ToolModule<unknown, AwsAuditProvider>["handler"],
};

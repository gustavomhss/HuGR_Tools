import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsAuditProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { ConfigRecorderStatusInput } from "./schema.js";
import { configRecorderStatusHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsAuditProvider> = {
  name: meta.name,
  description: meta.description,
  schema: ConfigRecorderStatusInput,
  handler: configRecorderStatusHandler as ToolModule<unknown, AwsAuditProvider>["handler"],
};

import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsCloudWatchProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { AlarmTriageInput } from "./schema.js";
import { alarmTriageHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsCloudWatchProvider> = {
  name: meta.name,
  description: meta.description,
  schema: AlarmTriageInput,
  handler: alarmTriageHandler as ToolModule<unknown, AwsCloudWatchProvider>["handler"],
};

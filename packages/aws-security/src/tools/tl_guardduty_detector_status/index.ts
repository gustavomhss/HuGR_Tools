import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsSecurityProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { GuardDutyDetectorStatusInput } from "./schema.js";
import { guarddutyDetectorStatusHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsSecurityProvider> = {
  name: meta.name,
  description: meta.description,
  schema: GuardDutyDetectorStatusInput,
  handler: guarddutyDetectorStatusHandler as ToolModule<unknown, AwsSecurityProvider>["handler"],
};

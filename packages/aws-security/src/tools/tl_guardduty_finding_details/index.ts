import type { ToolModule } from "@hugr/kernel/tool";
import type { AwsSecurityProvider } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { GuardDutyFindingDetailsInput } from "./schema.js";
import { guarddutyFindingDetailsHandler } from "./handler.js";

export const tool: ToolModule<unknown, AwsSecurityProvider> = {
  name: meta.name,
  description: meta.description,
  schema: GuardDutyFindingDetailsInput,
  handler: guarddutyFindingDetailsHandler as ToolModule<unknown, AwsSecurityProvider>["handler"],
};

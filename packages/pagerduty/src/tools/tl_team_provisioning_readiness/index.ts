import type { ToolModule } from "@hugr/kernel/tool";
import type { PagerDutyClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { TeamProvisioningReadinessInput } from "./schema.js";
import { teamProvisioningReadinessHandler } from "./handler.js";

export const tool: ToolModule<unknown, PagerDutyClient> = {
  name: meta.name,
  description: meta.description,
  schema: TeamProvisioningReadinessInput,
  handler: teamProvisioningReadinessHandler as ToolModule<unknown, PagerDutyClient>["handler"],
};

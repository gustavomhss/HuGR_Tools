import type { ToolModule } from "@hugr/kernel/tool";
import type { PagerDutyClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { ServiceOnboardingReadinessInput } from "./schema.js";
import { serviceOnboardingReadinessHandler } from "./handler.js";

export const tool: ToolModule<unknown, PagerDutyClient> = {
  name: meta.name,
  description: meta.description,
  schema: ServiceOnboardingReadinessInput,
  handler: serviceOnboardingReadinessHandler as ToolModule<unknown, PagerDutyClient>["handler"],
};

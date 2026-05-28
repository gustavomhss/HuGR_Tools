import type { ToolModule } from "@hugr/kernel/tool";
import type { PagerDutyClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { BusinessServiceWeeklyBriefingInput } from "./schema.js";
import { businessServiceWeeklyBriefingHandler } from "./handler.js";

export const tool: ToolModule<unknown, PagerDutyClient> = {
  name: meta.name,
  description: meta.description,
  schema: BusinessServiceWeeklyBriefingInput,
  handler: businessServiceWeeklyBriefingHandler as ToolModule<unknown, PagerDutyClient>["handler"],
};

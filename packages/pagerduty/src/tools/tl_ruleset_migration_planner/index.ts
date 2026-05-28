import type { ToolModule } from "@hugr/kernel/tool";
import type { PagerDutyClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { RulesetMigrationPlannerInput } from "./schema.js";
import { rulesetMigrationPlannerHandler } from "./handler.js";

export const tool: ToolModule<unknown, PagerDutyClient> = {
  name: meta.name,
  description: meta.description,
  schema: RulesetMigrationPlannerInput,
  handler: rulesetMigrationPlannerHandler as ToolModule<unknown, PagerDutyClient>["handler"],
};

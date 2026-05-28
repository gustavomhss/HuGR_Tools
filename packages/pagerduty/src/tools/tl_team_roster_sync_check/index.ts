import type { ToolModule } from "@hugr/kernel/tool";
import type { PagerDutyClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { TeamRosterSyncCheckInput } from "./schema.js";
import { teamRosterSyncCheckHandler } from "./handler.js";

export const tool: ToolModule<unknown, PagerDutyClient> = {
  name: meta.name,
  description: meta.description,
  schema: TeamRosterSyncCheckInput,
  handler: teamRosterSyncCheckHandler as ToolModule<unknown, PagerDutyClient>["handler"],
};

import type { ToolModule } from "@hugr/kernel/tool";
import type { PagerDutyClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { StatusPostReadyInput } from "./schema.js";
import { statusPostReadyHandler } from "./handler.js";

export const tool: ToolModule<unknown, PagerDutyClient> = {
  name: meta.name,
  description: meta.description,
  schema: StatusPostReadyInput,
  handler: statusPostReadyHandler as ToolModule<unknown, PagerDutyClient>["handler"],
};

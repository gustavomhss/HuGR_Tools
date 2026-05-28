import type { ToolModule } from "@hugr/kernel/tool";
import type { PagerDutyClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { AgentMemoryHygieneInput } from "./schema.js";
import { agentMemoryHygieneHandler } from "./handler.js";

export const tool: ToolModule<unknown, PagerDutyClient> = {
  name: meta.name,
  description: meta.description,
  schema: AgentMemoryHygieneInput,
  handler: agentMemoryHygieneHandler as ToolModule<unknown, PagerDutyClient>["handler"],
};

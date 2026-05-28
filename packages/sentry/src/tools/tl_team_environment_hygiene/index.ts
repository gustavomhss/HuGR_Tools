import type { ToolModule } from "@hugr/kernel/tool";
import type { SentryClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { TeamEnvironmentHygieneInput } from "./schema.js";
import { teamEnvironmentHygieneHandler } from "./handler.js";

export const tool: ToolModule<unknown, SentryClient> = {
  name: meta.name,
  description: meta.description,
  schema: TeamEnvironmentHygieneInput,
  handler: teamEnvironmentHygieneHandler as ToolModule<unknown, SentryClient>["handler"],
};

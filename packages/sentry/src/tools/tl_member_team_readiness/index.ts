import type { ToolModule } from "@hugr/kernel/tool";
import type { SentryClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { MemberTeamReadinessInput } from "./schema.js";
import { memberTeamReadinessHandler } from "./handler.js";

export const tool: ToolModule<unknown, SentryClient> = {
  name: meta.name,
  description: meta.description,
  schema: MemberTeamReadinessInput,
  handler: memberTeamReadinessHandler as ToolModule<unknown, SentryClient>["handler"],
};

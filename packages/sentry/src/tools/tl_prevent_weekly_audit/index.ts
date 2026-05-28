import type { ToolModule } from "@hugr/kernel/tool";
import type { SentryClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { PreventWeeklyAuditInput } from "./schema.js";
import { preventWeeklyAuditHandler } from "./handler.js";

export const tool: ToolModule<unknown, SentryClient> = {
  name: meta.name,
  description: meta.description,
  schema: PreventWeeklyAuditInput,
  handler: preventWeeklyAuditHandler as ToolModule<unknown, SentryClient>["handler"],
};

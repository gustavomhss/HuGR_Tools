import type { ToolModule } from "@hugr/kernel/tool";
import type { SentryClient } from "../../adapter/client.js";
import { meta } from "./meta.js";
import { DashboardTemplateAuditInput } from "./schema.js";
import { dashboardTemplateAuditHandler } from "./handler.js";

export const tool: ToolModule<unknown, SentryClient> = {
  name: meta.name,
  description: meta.description,
  schema: DashboardTemplateAuditInput,
  handler: dashboardTemplateAuditHandler as ToolModule<unknown, SentryClient>["handler"],
};

import type { ToolModule } from "@hugr/kernel/tool";
import type { DatadogClient } from "./adapter/client.js";
import { TOOL_DESCRIPTIONS } from "./tools/descriptions.js";
import { TOOL_SCHEMAS } from "./schemas/index.js";

import { dashboardDeletedHandler } from "./tools/dashboardDeleted.js";
import { dashboardDetailHandler } from "./tools/dashboardDetail.js";
import { dashboardEmbedDetailHandler } from "./tools/dashboardEmbedDetail.js";
import { dashboardEmbedsHandler } from "./tools/dashboardEmbeds.js";
import { dashboardListHandler } from "./tools/dashboardList.js";
import { dashboardListDetailHandler } from "./tools/dashboardListDetail.js";
import { dashboardListItemsHandler } from "./tools/dashboardListItems.js";
import { dashboardListsHandler } from "./tools/dashboardLists.js";
import { dashboardSharedHandler } from "./tools/dashboardShared.js";
import { dashboardSharedInvitesHandler } from "./tools/dashboardSharedInvites.js";
import { dashboardTemplateVarsHandler } from "./tools/dashboardTemplateVars.js";
import { dashboardWidgetsHandler } from "./tools/dashboardWidgets.js";

type ToolName = keyof typeof TOOL_SCHEMAS;

interface Entry {
  name: ToolName;
  handler: (rawParams: Record<string, unknown>, ctx: any) => Promise<any>;
}

const entries: Entry[] = [
  { name: "dashboard_deleted",        handler: dashboardDeletedHandler },
  { name: "dashboard_detail",         handler: dashboardDetailHandler },
  { name: "dashboard_embed_detail",   handler: dashboardEmbedDetailHandler },
  { name: "dashboard_embeds",         handler: dashboardEmbedsHandler },
  { name: "dashboard_list",           handler: dashboardListHandler },
  { name: "dashboard_list_detail",    handler: dashboardListDetailHandler },
  { name: "dashboard_list_items",     handler: dashboardListItemsHandler },
  { name: "dashboard_lists",          handler: dashboardListsHandler },
  { name: "dashboard_shared",         handler: dashboardSharedHandler },
  { name: "dashboard_shared_invites", handler: dashboardSharedInvitesHandler },
  { name: "dashboard_template_vars",  handler: dashboardTemplateVarsHandler },
  { name: "dashboard_widgets",        handler: dashboardWidgetsHandler },
];

export const tools: ToolModule<unknown, DatadogClient>[] = entries.map((e) => ({
  name: e.name,
  description: TOOL_DESCRIPTIONS[e.name as keyof typeof TOOL_DESCRIPTIONS] ?? e.name,
  schema: TOOL_SCHEMAS[e.name] as any,
  handler: e.handler as ToolModule<unknown, DatadogClient>["handler"],
}));

export const toolByName: Record<string, ToolModule<unknown, DatadogClient>> = Object.fromEntries(
  tools.map((t) => [t.name, t]),
);

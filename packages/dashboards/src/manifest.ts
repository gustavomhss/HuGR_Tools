import { z } from "zod";
import type { ToolModule } from "@hugr/kernel/tool";
import type { DatadogClient } from "./adapter/client.js";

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

// Common fields
const detailField = z.enum(["concise", "detailed"]).default("concise");

// --- FREE TOOLS ---

export const DashboardListInput = z.object({
  count: z.number().int().min(1).max(100).default(30),
  start: z.number().int().min(0).default(0),
  detail: detailField,
});

export const DashboardDetailInput = z.object({
  dashboard_id: z.string().min(1),
  detail: detailField,
});

export const DashboardWidgetsInput = z.object({
  dashboard_id: z.string().min(1),
  detail: detailField,
});

// --- PRO TOOLS ---

export const DashboardListsInput = z.object({
  detail: detailField,
});

export const DashboardListItemsInput = z.object({
  list_id: z.number().int(),
  detail: detailField,
});

export const DashboardListDetailInput = z.object({
  list_id: z.number().int(),
  detail: detailField,
});

export const DashboardSharedInput = z.object({
  token: z.string().min(1),
  detail: detailField,
});

export const DashboardSharedInvitesInput = z.object({
  token: z.string().min(1),
  page_size: z.number().int().min(1).max(100).default(20),
  page_number: z.number().int().min(0).default(0),
  detail: detailField,
});

export const DashboardEmbedsInput = z.object({
  detail: detailField,
});

export const DashboardEmbedDetailInput = z.object({
  embed_id: z.string().min(1),
  detail: detailField,
});

export const DashboardTemplateVarsInput = z.object({
  dashboard_id: z.string().min(1),
  detail: detailField,
});

export const DashboardDeletedInput = z.object({
  count: z.number().int().min(1).max(100).default(30),
  start: z.number().int().min(0).default(0),
  detail: detailField,
});

// --- Schema map (exported for tests) ---

export const TOOL_SCHEMAS = {
  dashboard_list: DashboardListInput,
  dashboard_detail: DashboardDetailInput,
  dashboard_widgets: DashboardWidgetsInput,
  dashboard_lists: DashboardListsInput,
  dashboard_list_items: DashboardListItemsInput,
  dashboard_list_detail: DashboardListDetailInput,
  dashboard_shared: DashboardSharedInput,
  dashboard_shared_invites: DashboardSharedInvitesInput,
  dashboard_embeds: DashboardEmbedsInput,
  dashboard_embed_detail: DashboardEmbedDetailInput,
  dashboard_template_vars: DashboardTemplateVarsInput,
  dashboard_deleted: DashboardDeletedInput,
} as const;

export type ToolName = keyof typeof TOOL_SCHEMAS;

// Inferred param types
export type DashboardListParams = z.infer<typeof DashboardListInput>;
export type DashboardDetailParams = z.infer<typeof DashboardDetailInput>;
export type DashboardWidgetsParams = z.infer<typeof DashboardWidgetsInput>;
export type DashboardListsParams = z.infer<typeof DashboardListsInput>;
export type DashboardListItemsParams = z.infer<typeof DashboardListItemsInput>;
export type DashboardListDetailParams = z.infer<typeof DashboardListDetailInput>;
export type DashboardSharedParams = z.infer<typeof DashboardSharedInput>;
export type DashboardSharedInvitesParams = z.infer<typeof DashboardSharedInvitesInput>;
export type DashboardEmbedsParams = z.infer<typeof DashboardEmbedsInput>;
export type DashboardEmbedDetailParams = z.infer<typeof DashboardEmbedDetailInput>;
export type DashboardTemplateVarsParams = z.infer<typeof DashboardTemplateVarsInput>;
export type DashboardDeletedParams = z.infer<typeof DashboardDeletedInput>;

export const tools: ToolModule<unknown, DatadogClient>[] = [
  {
    name: "dashboard_deleted",
    description: `List recently deleted Datadog dashboards with pagination. Returns CSV with id, title, author, created_at, and modified_at columns. Uses the filter[deleted]=true parameter on the dashboards API to retrieve soft-deleted dashboards. Pagination is controlled via count (default 30, max 100) and start parameters. PRO tier required. Zero deleted dashboards is a valid state and does not produce an error. Use this tool to audit recently deleted dashboards, identify accidental deletions, and support recovery workflows. Hints include total deleted dashboard count.`,
    schema: DashboardDeletedInput,
    premium: true,
    handler: dashboardDeletedHandler as ToolModule<unknown, DatadogClient>["handler"],
  },
  {
    name: "dashboard_detail",
    description: `Retrieve full configuration details for a specific Datadog dashboard by dashboard ID string. Returns YAML with id, title, description, layout_type, url, author_handle, created_at, modified_at, tags, notify_list, restricted_roles, widget_count, and template_variable_count. Use this tool to inspect a dashboard's complete metadata including access restrictions, notification settings, and content summary. FREE tier — no subscription required. YAML format preserves structure for dashboards with complex configurations and nested template variable definitions.`,
    schema: DashboardDetailInput,
    handler: dashboardDetailHandler as ToolModule<unknown, DatadogClient>["handler"],
  },
  {
    name: "dashboard_embed_detail",
    description: `Retrieve full details for a specific embeddable graph by embed ID string. Returns YAML with embed_id, graph_title, html (embed code), dash_name, dash_url, revoked status, and template_variables. Use this tool to inspect an embedded graph's complete configuration including the HTML embed code and source dashboard reference. PRO tier required. Note: the Embeddable Graphs API is a legacy feature and may be deprecated. YAML format preserves the HTML embed code structure. Useful for auditing external graph embeds.`,
    schema: DashboardEmbedDetailInput,
    premium: true,
    handler: dashboardEmbedDetailHandler as ToolModule<unknown, DatadogClient>["handler"],
  },
  {
    name: "dashboard_embeds",
    description: `List all embeddable graph objects in your Datadog organization. Returns CSV with embed_id, graph_title, dash_name, and revoked (true/false) columns. Embeddable graphs are standalone graph snapshots that can be embedded in external pages via iframe. Note: the Embeddable Graphs API is a legacy feature and may be deprecated. PRO tier required. Zero embeds is a valid state and does not produce an error. Use this tool to audit embedded graph usage and identify revoked or stale embed configurations across the organization.`,
    schema: DashboardEmbedsInput,
    premium: true,
    handler: dashboardEmbedsHandler as ToolModule<unknown, DatadogClient>["handler"],
  },
  {
    name: "dashboard_list",
    description: `List all Datadog dashboards with pagination. Returns CSV with id, title, layout_type (ordered/free), author, created_at, and modified_at columns. Pagination is controlled via count (default 30, max 100) and start parameters — the Datadog API has no server-side text search for dashboards. Use this tool as the primary entry point for dashboard discovery and inventory auditing across your organization. FREE tier — no subscription required. Hints include total dashboard count and layout type breakdown (ordered vs free). Useful for identifying stale or orphaned dashboards.`,
    schema: DashboardListInput,
    handler: dashboardListHandler as ToolModule<unknown, DatadogClient>["handler"],
  },
  {
    name: "dashboard_list_detail",
    description: `Retrieve full details for a specific dashboard list by numeric list ID. Returns YAML with id, name, type, dashboard_count, author, created, modified, and is_favorite fields. Use this tool to inspect a dashboard list's metadata including ownership and creation history. PRO tier required. YAML format provides the complete list configuration. Use dashboard_list_items to see the actual dashboards within the list. Useful for auditing list organization and understanding team dashboard collections.`,
    schema: DashboardListDetailInput,
    premium: true,
    handler: dashboardListDetailHandler as ToolModule<unknown, DatadogClient>["handler"],
  },
  {
    name: "dashboard_list_items",
    description: `List all dashboards contained within a specific dashboard list by numeric list ID. Returns CSV with id, title, type (custom_timeboard/custom_screenboard), author, is_shared, is_favorite, and modified columns. Use this tool to inspect the contents of a dashboard list, audit shared dashboards within a team's collection, and identify favorites. PRO tier required. Zero items in a list is a valid state and does not produce an error. Hints include item count and number of shared dashboards within the list.`,
    schema: DashboardListItemsInput,
    premium: true,
    handler: dashboardListItemsHandler as ToolModule<unknown, DatadogClient>["handler"],
  },
  {
    name: "dashboard_lists",
    description: `List all dashboard list objects configured in your Datadog organization. Returns CSV with id, name, dashboard_count, author, created, and modified columns. Dashboard lists are curated collections of dashboards organized by teams or topics. Use this tool to discover how dashboards are organized, audit list ownership, and identify unused or empty lists. PRO tier required. Returns org-wide dashboard list configuration. Zero lists is a valid state and does not produce an error. Hints include total list count across the organization.`,
    schema: DashboardListsInput,
    premium: true,
    handler: dashboardListsHandler as ToolModule<unknown, DatadogClient>["handler"],
  },
  {
    name: "dashboard_shared",
    description: `Retrieve sharing configuration for a publicly shared dashboard by its sharing token. Returns YAML with id, dashboard_id, public_url, share_type, status, author, created_at, updated_at, and global_time fields. Use this tool to inspect how a dashboard is shared externally, verify sharing status, and audit public access configurations. PRO tier required. YAML format preserves the sharing configuration structure. Useful for security audits of externally shared dashboards and verifying that public URLs are active and properly configured.`,
    schema: DashboardSharedInput,
    premium: true,
    handler: dashboardSharedHandler as ToolModule<unknown, DatadogClient>["handler"],
  },
  {
    name: "dashboard_shared_invites",
    description: `List invitations for a specific shared dashboard by sharing token. Returns CSV with email, access_type, and created_at columns. Shows who has been invited to view a shared dashboard and their access level. Pagination via page_size (default 20, max 100) and page_number parameters. PRO tier required. Zero invitations is a valid state and does not produce an error. Use this tool to audit sharing permissions, verify invitation status, and review external dashboard access. Hints include total invitation count for the shared dashboard.`,
    schema: DashboardSharedInvitesInput,
    premium: true,
    handler: dashboardSharedInvitesHandler as ToolModule<unknown, DatadogClient>["handler"],
  },
  {
    name: "dashboard_template_vars",
    description: `Extract all template variables defined in a Datadog dashboard. Returns CSV with name, default, prefix, and type columns. Template variables enable dynamic filtering within dashboards — users can switch between environments, services, or other dimensions. Use this tool to audit template variable configuration, identify dashboards with complex parameterization, and verify default values. PRO tier required. Zero template variables is a valid state (dashboard exists but has no variables). Hints include variable count.`,
    schema: DashboardTemplateVarsInput,
    premium: true,
    handler: dashboardTemplateVarsHandler as ToolModule<unknown, DatadogClient>["handler"],
  },
  {
    name: "dashboard_widgets",
    description: `Extract and flatten all widgets from a Datadog dashboard into a structured list. Returns CSV with widget_id, type, title, and query columns. Nested group widgets are recursively flattened (max depth 3) with path-based IDs (e.g. "1.0" for widget 1, child 0). Multi-query widgets join queries with " | ". Widgets without queries (note, image, iframe) show empty query. Use this tool to audit dashboard content, identify query patterns, and catalog widget usage across dashboards. FREE tier — no subscription required. Hints include widget count and type breakdown.`,
    schema: DashboardWidgetsInput,
    handler: dashboardWidgetsHandler as ToolModule<unknown, DatadogClient>["handler"],
  },
];

export const toolByName: Record<string, ToolModule<unknown, DatadogClient>> = Object.fromEntries(
  tools.map((t) => [t.name, t]),
);

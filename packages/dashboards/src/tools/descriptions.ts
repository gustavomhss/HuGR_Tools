// Dashboards tool descriptions — 12 Sentry-style descriptions (400+ chars each)
// Per PHASE2_SPEC section 6.2, G7 gate
// CSV/YAML columns in descriptions MUST match actual handler output columns exactly.

import type { ToolName } from "../schemas/index.js";

export const TOOL_DESCRIPTIONS: Record<ToolName, string> = {
  dashboard_list: `List all Datadog dashboards with pagination. Returns CSV with id, title, layout_type (ordered/free), author, created_at, and modified_at columns. Pagination is controlled via count (default 30, max 100) and start parameters — the Datadog API has no server-side text search for dashboards. Use this tool as the primary entry point for dashboard discovery and inventory auditing across your organization. FREE tier — no subscription required. Hints include total dashboard count and layout type breakdown (ordered vs free). Useful for identifying stale or orphaned dashboards.`,

  dashboard_detail: `Retrieve full configuration details for a specific Datadog dashboard by dashboard ID string. Returns YAML with id, title, description, layout_type, url, author_handle, created_at, modified_at, tags, notify_list, restricted_roles, widget_count, and template_variable_count. Use this tool to inspect a dashboard's complete metadata including access restrictions, notification settings, and content summary. FREE tier — no subscription required. YAML format preserves structure for dashboards with complex configurations and nested template variable definitions.`,

  dashboard_widgets: `Extract and flatten all widgets from a Datadog dashboard into a structured list. Returns CSV with widget_id, type, title, and query columns. Nested group widgets are recursively flattened (max depth 3) with path-based IDs (e.g. "1.0" for widget 1, child 0). Multi-query widgets join queries with " | ". Widgets without queries (note, image, iframe) show empty query. Use this tool to audit dashboard content, identify query patterns, and catalog widget usage across dashboards. FREE tier — no subscription required. Hints include widget count and type breakdown.`,

  dashboard_lists: `List all dashboard list objects configured in your Datadog organization. Returns CSV with id, name, dashboard_count, author, created, and modified columns. Dashboard lists are curated collections of dashboards organized by teams or topics. Use this tool to discover how dashboards are organized, audit list ownership, and identify unused or empty lists. PRO tier required. Returns org-wide dashboard list configuration. Zero lists is a valid state and does not produce an error. Hints include total list count across the organization.`,

  dashboard_list_items: `List all dashboards contained within a specific dashboard list by numeric list ID. Returns CSV with id, title, type (custom_timeboard/custom_screenboard), author, is_shared, is_favorite, and modified columns. Use this tool to inspect the contents of a dashboard list, audit shared dashboards within a team's collection, and identify favorites. PRO tier required. Zero items in a list is a valid state and does not produce an error. Hints include item count and number of shared dashboards within the list.`,

  dashboard_list_detail: `Retrieve full details for a specific dashboard list by numeric list ID. Returns YAML with id, name, type, dashboard_count, author, created, modified, and is_favorite fields. Use this tool to inspect a dashboard list's metadata including ownership and creation history. PRO tier required. YAML format provides the complete list configuration. Use dashboard_list_items to see the actual dashboards within the list. Useful for auditing list organization and understanding team dashboard collections.`,

  dashboard_shared: `Retrieve sharing configuration for a publicly shared dashboard by its sharing token. Returns YAML with id, dashboard_id, public_url, share_type, status, author, created_at, updated_at, and global_time fields. Use this tool to inspect how a dashboard is shared externally, verify sharing status, and audit public access configurations. PRO tier required. YAML format preserves the sharing configuration structure. Useful for security audits of externally shared dashboards and verifying that public URLs are active and properly configured.`,

  dashboard_shared_invites: `List invitations for a specific shared dashboard by sharing token. Returns CSV with email, access_type, and created_at columns. Shows who has been invited to view a shared dashboard and their access level. Pagination via page_size (default 20, max 100) and page_number parameters. PRO tier required. Zero invitations is a valid state and does not produce an error. Use this tool to audit sharing permissions, verify invitation status, and review external dashboard access. Hints include total invitation count for the shared dashboard.`,

  dashboard_embeds: `List all embeddable graph objects in your Datadog organization. Returns CSV with embed_id, graph_title, dash_name, and revoked (true/false) columns. Embeddable graphs are standalone graph snapshots that can be embedded in external pages via iframe. Note: the Embeddable Graphs API is a legacy feature and may be deprecated. PRO tier required. Zero embeds is a valid state and does not produce an error. Use this tool to audit embedded graph usage and identify revoked or stale embed configurations across the organization.`,

  dashboard_embed_detail: `Retrieve full details for a specific embeddable graph by embed ID string. Returns YAML with embed_id, graph_title, html (embed code), dash_name, dash_url, revoked status, and template_variables. Use this tool to inspect an embedded graph's complete configuration including the HTML embed code and source dashboard reference. PRO tier required. Note: the Embeddable Graphs API is a legacy feature and may be deprecated. YAML format preserves the HTML embed code structure. Useful for auditing external graph embeds.`,

  dashboard_template_vars: `Extract all template variables defined in a Datadog dashboard. Returns CSV with name, default, prefix, and type columns. Template variables enable dynamic filtering within dashboards — users can switch between environments, services, or other dimensions. Use this tool to audit template variable configuration, identify dashboards with complex parameterization, and verify default values. PRO tier required. Zero template variables is a valid state (dashboard exists but has no variables). Hints include variable count.`,

  dashboard_deleted: `List recently deleted Datadog dashboards with pagination. Returns CSV with id, title, author, created_at, and modified_at columns. Uses the filter[deleted]=true parameter on the dashboards API to retrieve soft-deleted dashboards. Pagination is controlled via count (default 30, max 100) and start parameters. PRO tier required. Zero deleted dashboards is a valid state and does not produce an error. Use this tool to audit recently deleted dashboards, identify accidental deletions, and support recovery workflows. Hints include total deleted dashboard count.`,
};

export const SAFETY_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
} as const;

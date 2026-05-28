// Dashboards Server — 12 Zod schemas
// All input validation for dashboard, list, shared, and embed tools

import { z } from "zod";

// Common fields
const detailField = z.enum(["concise", "detailed"]).default("concise");

// --- FREE TOOLS ---

const DashboardListInput = z.object({
  count: z.number().int().min(1).max(100).default(30),
  start: z.number().int().min(0).default(0),
  detail: detailField,
});

const DashboardDetailInput = z.object({
  dashboard_id: z.string().min(1),
  detail: detailField,
});

const DashboardWidgetsInput = z.object({
  dashboard_id: z.string().min(1),
  detail: detailField,
});

// --- PRO TOOLS ---

const DashboardListsInput = z.object({
  detail: detailField,
});

const DashboardListItemsInput = z.object({
  list_id: z.number().int(),
  detail: detailField,
});

const DashboardListDetailInput = z.object({
  list_id: z.number().int(),
  detail: detailField,
});

const DashboardSharedInput = z.object({
  token: z.string().min(1),
  detail: detailField,
});

const DashboardSharedInvitesInput = z.object({
  token: z.string().min(1),
  page_size: z.number().int().min(1).max(100).default(20),
  page_number: z.number().int().min(0).default(0),
  detail: detailField,
});

const DashboardEmbedsInput = z.object({
  detail: detailField,
});

const DashboardEmbedDetailInput = z.object({
  embed_id: z.string().min(1),
  detail: detailField,
});

const DashboardTemplateVarsInput = z.object({
  dashboard_id: z.string().min(1),
  detail: detailField,
});

const DashboardDeletedInput = z.object({
  count: z.number().int().min(1).max(100).default(30),
  start: z.number().int().min(0).default(0),
  detail: detailField,
});

// --- Schema Registry ---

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

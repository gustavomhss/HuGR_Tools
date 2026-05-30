import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import { OnboardingReadinessCheckInput } from "./schema.js";
import type { OnboardingReadinessCheckParams } from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/cloudflare-output.js";
import type { CloudflareClient, CloudflareResponse } from "../../adapter/client";

void OnboardingReadinessCheckInput;

// ─── Internal response types ─────────────────────────────────────

interface ResultInfo { page: number; per_page: number; count: number; total_count: number; }

interface RawRole { id: string; name: string; description: string; permissions: Record<string, unknown>; }

interface RawPermGroup {
  id: string; name: string;
  meta?: { label?: string; description?: string };
  permissions: Array<{ id: string; key: string }>;
}

interface RawResourceGroup {
  id: string; name: string;
  meta?: { key?: string; editable?: string };
  scope?: { key?: string; objects?: Array<{ key: string }> };
}

interface RawMember {
  id: string;
  user?: { id?: string; email?: string; first_name?: string; last_name?: string };
  status?: string;
  roles?: Array<{ id: string; name: string; description: string }>;
}

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchRoles(
  ctx: ToolContext<CloudflareClient>,
  params: OnboardingReadinessCheckParams,
): Promise<CloudflareResponse<RawRole[]>> {
  const q: Record<string, string> = { per_page: String(params.per_page ?? 50) };
  return ctx.provider.get<RawRole[]>(`/accounts/${params.account_id}/roles`, q);
}

async function fetchPermissionGroups(
  ctx: ToolContext<CloudflareClient>,
  params: OnboardingReadinessCheckParams,
): Promise<CloudflareResponse<RawPermGroup[]>> {
  const q: Record<string, string> = { per_page: String(params.per_page ?? 50) };
  return ctx.provider.get<RawPermGroup[]>(`/accounts/${params.account_id}/iam/permission_groups`, q);
}

async function fetchResourceGroups(
  ctx: ToolContext<CloudflareClient>,
  params: OnboardingReadinessCheckParams,
): Promise<CloudflareResponse<RawResourceGroup[]>> {
  const q: Record<string, string> = { per_page: String(params.per_page ?? 50) };
  return ctx.provider.get<RawResourceGroup[]>(`/accounts/${params.account_id}/iam/resource_groups`, q);
}

async function fetchMembers(
  ctx: ToolContext<CloudflareClient>,
  params: OnboardingReadinessCheckParams,
): Promise<CloudflareResponse<RawMember[]>> {
  const q: Record<string, string> = { per_page: String(params.per_page ?? 50) };
  return ctx.provider.get<RawMember[]>(`/accounts/${params.account_id}/members`, q);
}

// ─── Extract helpers ─────────────────────────────────────────────

interface ExtractedRole {
  id: string;
  name: string;
  description: string;
}

interface ExtractedPermGroup {
  id: string;
  name: string;
  label: string;
  description: string;
}

interface ExtractedResourceGroup {
  id: string;
  name: string;
  scope_key: string;
  objects_count: string;
}

interface ExtractedMember {
  email: string;
  name: string;
  status: string;
  role_names: string;
}

function extractRoles(resp: CloudflareResponse<RawRole[]>): ExtractedRole[] {
  return (resp.result ?? [])
    .filter(r => r.id && r.id !== "")
    .map(r => ({ id: r.id, name: r.name, description: r.description ?? "" }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

function extractPermGroups(resp: CloudflareResponse<RawPermGroup[]>): ExtractedPermGroup[] {
  return (resp.result ?? [])
    .filter(r => r.id && r.id !== "")
    .map(r => ({ id: r.id, name: r.name, label: r.meta?.label ?? r.name, description: r.meta?.description ?? "" }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

function extractResourceGroups(resp: CloudflareResponse<RawResourceGroup[]>): ExtractedResourceGroup[] {
  return (resp.result ?? [])
    .filter(r => r.id && r.id !== "")
    .map(r => ({ id: r.id, name: r.name, scope_key: r.scope?.key ?? "", objects_count: String(r.scope?.objects?.length ?? 0) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

function extractMembers(resp: CloudflareResponse<RawMember[]>): ExtractedMember[] {
  return (resp.result ?? [])
    .map(m => ({
      email: m.user?.email ?? "unknown",
      name: ((m.user?.first_name ?? "") + " " + (m.user?.last_name ?? "")).trim(),
      status: m.status ?? "unknown",
      role_names: (m.roles ?? []).map(r => r.name).join(", "),
    }))
    .sort((a, b) => a.email.localeCompare(b.email));
}

// ─── Handler ─────────────────────────────────────────────────────

export const onboardingReadinessCheckHandler = async (
  rawParams: OnboardingReadinessCheckParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as OnboardingReadinessCheckParams;

  // Step 1: Fetch data in parallel
  const [r1, r2, r3, r4] = await Promise.allSettled([
    fetchRoles(ctx, params),
    fetchPermissionGroups(ctx, params),
    fetchResourceGroups(ctx, params),
    fetchMembers(ctx, params),
  ]);

  // CRITICAL calls — re-throw on failure
  if (r1.status === "rejected") throw r1.reason as Error;
  if (r2.status === "rejected") throw r2.reason as Error;
  if (r3.status === "rejected") throw r3.reason as Error;

  // ENRICHMENT call — degrade gracefully
  const degraded: string[] = [];
  if (r4.status === "rejected") degraded.push("Members");
  const membersResp: CloudflareResponse<RawMember[]> = r4.status === "fulfilled"
    ? r4.value
    : { success: false, errors: [], messages: [], result: [] };

  // Step 2: Transform
  const roles = extractRoles(r1.value);
  const permGroups = extractPermGroups(r2.value);
  const resourceGroups = extractResourceGroups(r3.value);
  const members = extractMembers(membersResp);

  // Step 5: Aggregate summary
  const roleCount = roles.length;
  const permGroupCount = permGroups.length;
  const resGroupCount = resourceGroups.length;
  const memberCount = members.length;
  const readinessStatus = roleCount > 0 && permGroupCount > 0 ? "READY" : "INCOMPLETE";

  // Step 3: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");

  const roleRows: Record<string, string>[] = roles.slice(0, maxResults).map((r) => ({
    "ID": r.id,
    "Name": r.name,
    "Description": r.description,
  }));
  const pgRows: Record<string, string>[] = permGroups.slice(0, maxResults).map((r) => ({
    "ID": r.id,
    "Name": r.name,
    "Label": r.label,
    "Description": r.description,
  }));
  const rgRows: Record<string, string>[] = resourceGroups.slice(0, maxResults).map((r) => ({
    "ID": r.id,
    "Name": r.name,
    "Scope Key": r.scope_key,
    "Object Count": r.objects_count,
  }));
  const memberRows: Record<string, string>[] = members.slice(0, maxResults).map((m) => ({
    "Email": m.email,
    "Name": m.name,
    "Status": m.status,
    "Assigned Roles": m.role_names,
  }));

  const contextLine = `IAM readiness for account ${params.account_id}: ${roleCount} roles, ${permGroupCount} permission groups, ${resGroupCount} resource groups, ${memberCount} current members \u2014 readiness: ${readinessStatus}`;

  const rolesCSV = formatCSV(["ID", "Name", "Description"], roleRows);
  const pgCSV = formatCSV(["ID", "Name", "Label", "Description"], pgRows);
  const rgCSV = formatCSV(["ID", "Name", "Scope Key", "Object Count"], rgRows);
  const membersCSV = formatCSV(["Email", "Name", "Status", "Assigned Roles"], memberRows);

  const sections = [
    `## Available Roles\n${rolesCSV}`,
    `## Permission Groups\n${pgCSV}`,
    `## Resource Groups\n${rgCSV}`,
    `## Current Members\n${membersCSV}`,
  ].join("\n\n");

  const content = `${contextLine}\n\n${sections}`;
  const totalRows = roles.length + permGroups.length + resourceGroups.length + members.length;
  const shownRows = roleRows.length + pgRows.length + rgRows.length + memberRows.length;

  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, totalRows, shownRows, 0);

  // Step 4: Hints
  const hints: string[] = [
    "Roles define broad permission sets assigned to account members (e.g., Administrator, Billing). Roles are selected when inviting new members.",
    "Permission groups define fine-grained access scopes for specific Cloudflare products (e.g., Workers, DNS). Used to restrict what a member can manage.",
    "Resource groups scope IAM policies to specific Cloudflare resources (zones, workers) rather than the entire account.",
    "Member status values: 'accepted' = active member with full access, 'pending' = invitation sent but not yet accepted by the user.",
  ];

  if (readinessStatus === "INCOMPLETE") {
    hints.push(`Onboarding readiness incomplete: ${roleCount} roles and ${permGroupCount} permission groups found. At least 1 role and 1 permission group must exist before provisioning new members.`);
  }
  if (resGroupCount === 0) {
    hints.push("No resource groups configured. New members provisioned without resource groups will have access to all account-level resources unless restricted elsewhere.");
  }
  if (memberCount > 0) {
    hints.push(`${memberCount} existing members found. Review their assigned roles before provisioning new members to ensure consistent access patterns.`);
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  return { content: trimmed, hints, pagination };
};

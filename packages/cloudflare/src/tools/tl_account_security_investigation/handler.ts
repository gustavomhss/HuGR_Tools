// ─── Imports ─────────────────────────────────────────────────────

import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import { AccountSecurityInvestigationInput } from "./schema.js";
import type {
  AccountSecurityInvestigationParams,
  TokenRow,
  AuditEventRow,
  MemberRow,
  SuspectActor,
  AssessmentFlags,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/cloudflare-output.js";
import type { CloudflareClient, CloudflareResponse } from "../../adapter/client";

// Suppress unused import warning — schema is consumed by the tool registration layer
void AccountSecurityInvestigationInput;

// ─── Internal API response types ─────────────────────────────────

interface RawPermissionGroup { id: string; name: string; }
interface RawPolicy {
  effect: string;
  resources: Record<string, string>;
  permission_groups: RawPermissionGroup[];
}
interface RawToken {
  id: string;
  name: string;
  status: string;
  policies: RawPolicy[];
  last_used_on: string | null;
  modified_on: string;
  not_before: string | null;
  expires_on: string | null;
}
interface RawAuditEvent {
  id: string;
  action: { type: string; result: string };
  actor: { id: string; email: string; type: string; ip?: string };
  when: string;
  resource: { id: string; type: string };
}
interface RawMemberUser { id: string; email: string; first_name: string; last_name: string; }
interface RawMemberRole { id: string; name: string; description: string; }
interface RawMember { id: string; user: RawMemberUser; status: string; roles: RawMemberRole[]; }
interface RawMemberDetailUser extends RawMemberUser {
  two_factor_authentication_enabled: boolean;
}
interface RawMemberDetail {
  id: string;
  user: RawMemberDetailUser;
  status: string;
  roles: RawMemberRole[];
}

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchTokens(
  ctx: ToolContext<CloudflareClient>,
  params: AccountSecurityInvestigationParams,
): Promise<CloudflareResponse<RawToken[]>> {
  return ctx.provider.get<RawToken[]>(`/accounts/${params.account_id}/tokens`, {});
}

async function fetchAuditLogs(
  ctx: ToolContext<CloudflareClient>,
  params: AccountSecurityInvestigationParams,
): Promise<CloudflareResponse<RawAuditEvent[]>> {
  const query: Record<string, string> = { since: params.event_time_start };
  if (params.event_time_end) query.before = params.event_time_end;
  if (params.actor_ip) query["actor.ip"] = params.actor_ip;
  return ctx.provider.get<RawAuditEvent[]>(`/accounts/${params.account_id}/audit_logs`, query);
}

async function fetchMembers(
  ctx: ToolContext<CloudflareClient>,
  params: AccountSecurityInvestigationParams,
): Promise<CloudflareResponse<RawMember[]>> {
  return ctx.provider.get<RawMember[]>(`/accounts/${params.account_id}/members`, {});
}

async function fetchMemberDetail(
  ctx: ToolContext<CloudflareClient>,
  params: AccountSecurityInvestigationParams,
  memberId: string,
): Promise<CloudflareResponse<RawMemberDetail>> {
  return ctx.provider.get<RawMemberDetail>(`/accounts/${params.account_id}/members/${memberId}`, {});
}

// ─── Transform helpers ───────────────────────────────────────────

function extractTokens(result: RawToken[]): TokenRow[] {
  return result.map(t => ({
    name: t.name,
    id: t.id,
    status: t.status,
    policyScopes: t.policies
      .map(p => p.permission_groups.map(g => g.name).join(", "))
      .join(" | "),
    lastUsedOn: t.last_used_on ?? "",
    expiresOn: t.expires_on ?? "",
  }));
}

function filterTokensByPrefix(tokens: TokenRow[], prefix?: string): TokenRow[] {
  if (!prefix) return tokens;
  const lower = prefix.toLowerCase();
  return tokens.filter(
    t => t.name.toLowerCase().startsWith(lower) || t.id.startsWith(prefix),
  );
}

function extractAuditEvents(result: RawAuditEvent[]): AuditEventRow[] {
  return result
    .map(e => ({
      when: e.when,
      actorEmail: e.actor.email,
      actorId: e.actor.id,
      actorIp: e.actor.ip ?? "unknown",
      actorType: e.actor.type,
      actionType: e.action.type,
      actionResult: e.action.result,
      resourceType: e.resource.type,
      resourceId: e.resource.id,
      memberRole: "unknown",
    }))
    .sort((a, b) => b.when.localeCompare(a.when));
}

function extractMembers(result: RawMember[]): MemberRow[] {
  return result.map(m => ({
    id: m.id,
    email: m.user.email,
    firstName: m.user.first_name,
    lastName: m.user.last_name,
    status: m.status,
    roleNames: m.roles.map(r => r.name).join(", "),
  }));
}

function joinEventsWithActors(events: AuditEventRow[], members: MemberRow[]): AuditEventRow[] {
  const byEmail = new Map(members.map(m => [m.email, m]));
  return events.map(e => ({
    ...e,
    memberRole: byEmail.get(e.actorEmail)?.roleNames ?? "unknown",
  }));
}

function computeSuspectActor(detail: RawMemberDetail, events: AuditEventRow[]): SuspectActor {
  return {
    id: detail.id,
    email: detail.user.email,
    fullName: `${detail.user.first_name} ${detail.user.last_name}`.trim(),
    status: detail.status,
    twoFaEnabled: detail.user.two_factor_authentication_enabled ?? false,
    roles: detail.roles.map(r => r.name),
    eventCount: events.filter(e => e.actorEmail === detail.user.email).length,
  };
}

function computeAssessmentFlags(
  matchedTokens: TokenRow[],
  eventsWithActors: AuditEventRow[],
  suspectActor: SuspectActor | null,
  params: AccountSecurityInvestigationParams,
): AssessmentFlags {
  const start = params.event_time_start;
  const end = params.event_time_end ?? new Date().toISOString();

  const highRiskTokens = matchedTokens.filter(t => {
    const scope = t.policyScopes.toLowerCase();
    const risky = scope.includes("write") || scope.includes("edit") || scope.includes("admin");
    if (!risky || t.status !== "active") return false;
    return !t.lastUsedOn || (t.lastUsedOn >= start && t.lastUsedOn <= end);
  });

  const uniqueActorCount = new Set(eventsWithActors.map(e => e.actorEmail)).size;
  const failedActionCount = eventsWithActors.filter(e => e.actionResult === "failed").length;

  const suspiciousPatterns: string[] = [];
  if (uniqueActorCount > 1) suspiciousPatterns.push("Multiple actors active in event window");
  if (highRiskTokens.length > 0) {
    suspiciousPatterns.push("High-permission token(s) were active during event window");
  }
  if (suspectActor !== null && !suspectActor.twoFaEnabled) {
    suspiciousPatterns.push("Acting user does not have 2FA enabled");
  }
  if (eventsWithActors.length === 0) suspiciousPatterns.push("No audit events found in specified window");

  return { highRiskTokens, uniqueActorCount, failedActionCount, suspiciousPatterns };
}

function buildOutputContent(
  matchedTokens: TokenRow[],
  eventsWithActors: AuditEventRow[],
  suspectActor: SuspectActor | null,
  flags: AssessmentFlags,
  params: AccountSecurityInvestigationParams,
  maxAuditRows: number,
): string {
  const endLabel = params.event_time_end ?? "now";
  const contextLine = `Security investigation for account ${params.account_id} — event window: ${params.event_time_start} to ${endLabel}. Found ${matchedTokens.length} token(s), ${eventsWithActors.length} audit event(s), ${flags.uniqueActorCount} unique actor(s).`;

  const tokenHeaders = ["Name", "Token ID", "Status", "Permission Scopes", "Last Used", "Expires On"];
  const tokenRows: Record<string, string>[] = matchedTokens.map(t => ({
    "Name": t.name,
    "Token ID": t.id,
    "Status": t.status,
    "Permission Scopes": t.policyScopes,
    "Last Used": t.lastUsedOn || "N/A",
    "Expires On": t.expiresOn || "Never",
  }));

  const shownAudit = eventsWithActors.slice(0, maxAuditRows);
  const auditHeaders = ["Timestamp", "Actor Email", "Actor Role", "Action Type", "Resource Type", "IP Address"];
  const auditRows: Record<string, string>[] = shownAudit.map(e => ({
    "Timestamp": e.when,
    "Actor Email": e.actorEmail,
    "Actor Role": e.memberRole,
    "Action Type": e.actionType,
    "Resource Type": e.resourceType,
    "IP Address": e.actorIp,
  }));

  const identitySection = suspectActor
    ? `Name: ${suspectActor.fullName}\nEmail: ${suspectActor.email}\nStatus: ${suspectActor.status}\nRoles: ${suspectActor.roles.join(", ")}\n2FA Enabled: ${suspectActor.twoFaEnabled}\nAudit Events: ${suspectActor.eventCount}`
    : "(No matching account member identified)";

  const assessmentSection = flags.suspiciousPatterns.length > 0
    ? flags.suspiciousPatterns.map(p => `- ${p}`).join("\n")
    : "- No suspicious patterns detected";

  return [
    contextLine, "",
    "## Token Inventory",
    formatCSV(tokenHeaders, tokenRows),
    "",
    "## Audit Trail",
    formatCSV(auditHeaders, auditRows),
    "",
    "## Acting User Identity",
    identitySection,
    "",
    "## Compromise Assessment",
    assessmentSection,
  ].join("\n");
}

function buildHints(
  matchedTokens: TokenRow[],
  auditEvents: AuditEventRow[],
  flags: AssessmentFlags,
  suspectActor: SuspectActor | null,
  params: AccountSecurityInvestigationParams,
  degraded: string[],
): string[] {
  const hints: string[] = [
    "Token status values: active, disabled, expired.",
    "Audit log actor.type can be 'user', 'cloudflare', or 'service_token' — entries with type 'service_token' indicate API token usage rather than direct user login.",
    "Token prefix matching is client-side: the exposed prefix originates from external scanners and is not searchable via the Cloudflare API.",
    "Audit logs are paginated; results shown reflect the first page (up to 100 entries). Narrow the event window if the event volume exceeds one page.",
  ];

  if (matchedTokens.length > 0 && params.token_prefix) {
    hints.push(`${matchedTokens.length} token(s) matched prefix '${params.token_prefix}' — review their permission scopes and revoke immediately if compromise is confirmed.`);
  }
  if (auditEvents.length === 0) {
    hints.push("No audit events found in the specified time window. Verify that event_time_start and event_time_end are correct and that the account has audit logging enabled.");
  }
  if (flags.highRiskTokens.length > 0) {
    hints.push(`${flags.highRiskTokens.length} high-permission token(s) with edit or admin scope were active during the event window — consider immediate revocation pending investigation outcome.`);
  }
  if (suspectActor !== null && !suspectActor.twoFaEnabled) {
    hints.push(`Acting user '${suspectActor.email}' does not have two-factor authentication enabled — this increases account takeover risk.`);
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }
  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

export const accountSecurityInvestigationHandler = async (
  rawParams: AccountSecurityInvestigationParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as AccountSecurityInvestigationParams;

  // Step 1: Parallel fetch (c1, c2, c3)
  const [tokensResult, auditResult, membersResult] = await Promise.allSettled([
    fetchTokens(ctx, params),
    fetchAuditLogs(ctx, params),
    fetchMembers(ctx, params),
  ]);

  if (tokensResult.status === "rejected") throw tokensResult.reason as Error;
  if (auditResult.status === "rejected") throw auditResult.reason as Error;

  const degraded: string[] = [];
  const rawMembers = membersResult.status === "fulfilled" ? (membersResult.value.result ?? []) : [];
  if (membersResult.status === "rejected") degraded.push("Members");

  // Step 2: Transform (t1–t5)
  const tokens = extractTokens(tokensResult.value.result ?? []);
  const matchedTokens = filterTokensByPrefix(tokens, params.token_prefix);
  const auditEvents = extractAuditEvents(auditResult.value.result ?? []);
  const members = extractMembers(rawMembers);
  const eventsWithActors = joinEventsWithActors(auditEvents, members);

  // Step 2b: Optional c4 — suspect actor detail
  const auditActorEmails = new Set(auditEvents.map(e => e.actorEmail));
  const matchedMember = members.find(m => auditActorEmails.has(m.email));
  let suspectActor: SuspectActor | null = null;
  if (matchedMember) {
    const [detailResult] = await Promise.allSettled([
      fetchMemberDetail(ctx, params, matchedMember.id),
    ]);
    if (detailResult.status === "fulfilled" && detailResult.value.result) {
      suspectActor = computeSuspectActor(detailResult.value.result, eventsWithActors);
    }
  }

  // Step 2c: Compute assessment flags (t7)
  const flags = computeAssessmentFlags(matchedTokens, eventsWithActors, suspectActor, params);

  // Step 3: Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxAuditRows = getMaxResults("concise");
  const content = buildOutputContent(matchedTokens, eventsWithActors, suspectActor, flags, params, maxAuditRows);
  const shownCount = Math.min(eventsWithActors.length, maxAuditRows);
  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, eventsWithActors.length, shownCount, 0);

  // Step 4: Hints
  const hints = buildHints(matchedTokens, auditEvents, flags, suspectActor, params, degraded);

  return { content: trimmed, hints, pagination };
};

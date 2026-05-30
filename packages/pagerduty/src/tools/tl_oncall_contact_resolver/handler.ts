import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { PagerDutyClient } from "../../adapter/client.js";
import { OncallContactResolverInput } from "./schema.js";
import type {
  OncallContactResolverParams,
  EscalationPoliciesListResponse,
  EscalationPolicyDetailResponse,
  EscalationPolicyFull,
  EscalationRule,
  OncallsListResponse,
  OncallEntry,
  UserDetailResponse,
  UserDetail,
  ScheduleDetailResponse,
  ScheduleDetail,
  PolicyRule,
  OncallSlot,
  EnrichedOncall,
  RotationChange,
} from "./types.js";
import {
  formatCSV,
  enforceTokenBudget,
  getTokenBudget,
  getMaxResults,
} from "../../adapter/pagerduty-output.js";
import { noDataError, validateRequiredString } from "../../adapter/pagerduty-errors.js";

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchEscalationPolicies(
  ctx: ToolContext<PagerDutyClient>,
  query: string,
): Promise<EscalationPoliciesListResponse> {
  return ctx.provider.get<EscalationPoliciesListResponse>("/escalation_policies", {
    query,
    limit: "10",
  });
}

async function fetchEscalationPolicyDetail(
  ctx: ToolContext<PagerDutyClient>,
  policyId: string,
): Promise<EscalationPolicyDetailResponse> {
  return ctx.provider.get<EscalationPolicyDetailResponse>(
    `/escalation_policies/${policyId}`,
    { "include[]": "targets" },
  );
}

async function fetchOncalls(
  ctx: ToolContext<PagerDutyClient>,
  policyId: string,
  since: string,
  until: string,
): Promise<OncallsListResponse> {
  return ctx.provider.get<OncallsListResponse>("/oncalls", {
    "escalation_policy_ids[]": policyId,
    since,
    until,
    "include[]": "users",
  });
}

async function fetchUserDetail(
  ctx: ToolContext<PagerDutyClient>,
  userId: string,
): Promise<UserDetailResponse | null> {
  try {
    return await ctx.provider.get<UserDetailResponse>(`/users/${userId}`, {
      "include[]": "contact_methods",
    });
  } catch {
    return null;
  }
}

async function fetchScheduleDetail(
  ctx: ToolContext<PagerDutyClient>,
  scheduleId: string,
  since: string,
  until: string,
): Promise<ScheduleDetailResponse | null> {
  try {
    return await ctx.provider.get<ScheduleDetailResponse>(`/schedules/${scheduleId}`, {
      since,
      until,
    });
  } catch {
    return null;
  }
}

// ─── Transform helpers ────────────────────────────────────────────

function extractPolicyRules(rules: EscalationRule[]): PolicyRule[] {
  return rules.map((rule, index) => ({
    level: index + 1,
    escalation_delay_in_minutes: rule.escalation_delay_in_minutes,
    schedule_targets: rule.targets
      .filter((t) => t.type === "schedule_reference")
      .map((t) => ({ id: t.id, name: t.summary })),
    user_targets: rule.targets
      .filter((t) => t.type === "user_reference")
      .map((t) => ({ id: t.id, name: t.summary })),
  }));
}

function groupOncallSlots(oncalls: OncallEntry[]): OncallSlot[] {
  return [...oncalls]
    .sort((a, b) => a.escalation_level - b.escalation_level)
    .map((o) => ({
      escalation_level: o.escalation_level,
      user_id: o.user.id,
      user_name: o.user.name,
      user_email: o.user.email,
      schedule_id: o.schedule?.id ?? null,
      schedule_name: o.schedule?.name ?? "Direct user target",
      start: o.start,
      end: o.end,
    }));
}

function enrichOncalls(slots: OncallSlot[], user: UserDetail | null): EnrichedOncall[] {
  return slots.map((slot) => {
    if (user && slot.user_id === user.id) {
      const phone =
        user.contact_methods?.find((m) => m.type === "phone_contact_method")?.address ?? null;
      return { ...slot, time_zone: user.time_zone, role: user.role, contact_phone: phone };
    }
    return { ...slot, time_zone: "N/A", role: "N/A", contact_phone: null };
  });
}

function computeRotationChanges(
  schedule: ScheduleDetail | null,
  since: string,
  until: string,
): RotationChange[] {
  if (!schedule) return [];
  const entries = schedule.final_schedule?.rendered_schedule_entries ?? [];
  if (entries.length < 2) return [];
  const changes: RotationChange[] = [];
  for (let i = 0; i < entries.length - 1; i++) {
    const curr = entries[i]!;
    const next = entries[i + 1]!;
    const changeTime = curr.end;
    if (curr.end === next.start || (changeTime >= since && changeTime <= until)) {
      changes.push({
        change_time: changeTime,
        outgoing_user: { id: curr.user.id, name: curr.user.name },
        incoming_user: { id: next.user.id, name: next.user.name },
        schedule_name: schedule.name,
      });
    }
  }
  return changes;
}

function formatPolicyKV(policyDetail: EscalationPolicyFull, policyRules: PolicyRule[]): string {
  const teamNames = policyDetail.teams.map((t) => t.name).join(", ") || "None";
  const ruleLines = policyRules.map((r) => {
    const scheduleNames = r.schedule_targets.map((s) => s.name).join(", ");
    const userNames = r.user_targets.map((u) => u.name).join(", ");
    const targets = [scheduleNames, userNames].filter(Boolean).join(", ") || "None";
    return `  Level ${r.level}: ${r.escalation_delay_in_minutes} min delay → ${targets}`;
  });
  return [
    `Policy Name: ${policyDetail.name}`,
    `Teams: ${teamNames}`,
    `Escalation Rules: ${policyRules.length} rule(s)`,
    ...ruleLines,
  ].join("\n");
}

// ─── Handler ──────────────────────────────────────────────────────

export const oncallContactResolverHandler = async (
  rawParams: Record<string, unknown>,
  ctx: ToolContext<PagerDutyClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as OncallContactResolverParams;
  validateRequiredString(params.query, "query");

  // Step 1: c1 — list escalation policies (CRITICAL)
  const c1 = await fetchEscalationPolicies(ctx, params.query);
  if (!c1.escalation_policies.length) {
    throw noDataError("EscalationPolicy", `query "${params.query}"`);
  }
  const selectedPolicy =
    c1.escalation_policies.find((p) =>
      p.name.toLowerCase().includes(params.query.toLowerCase()),
    ) ?? c1.escalation_policies[0]!;

  // Step 2: c2 — fetch policy detail (CRITICAL)
  const c2 = await fetchEscalationPolicyDetail(ctx, selectedPolicy.id);
  const policyDetail = c2.escalation_policy;
  const policyRules = extractPolicyRules(policyDetail.escalation_rules);

  // Step 3: c3 + c5 in parallel (c5 only in HANDOFF mode)
  const sinceTs = params.since ?? new Date().toISOString();
  const untilTs = params.until ?? new Date(Date.now() + 3600000).toISOString();
  const scheduleTarget = policyDetail.escalation_rules[0]?.targets.find(
    (t) => t.type === "schedule_reference",
  );
  const scheduleCall =
    params.mode === "HANDOFF" && scheduleTarget
      ? fetchScheduleDetail(ctx, scheduleTarget.id, sinceTs, untilTs)
      : Promise.resolve(null);

  const [r3, r5] = await Promise.allSettled([
    fetchOncalls(ctx, policyDetail.id, sinceTs, untilTs),
    scheduleCall,
  ]);

  if (r3.status === "rejected") throw r3.reason as Error;
  const oncallsData = r3.value;
  const scheduleData = r5.status === "fulfilled" ? r5.value : null;
  const degraded: string[] = [];
  if (r5.status === "rejected") degraded.push("Schedule");

  // Step 4: c4 — enrich primary on-call user (ENRICHMENT, depends on c3)
  const primaryOncall = oncallsData.oncalls.find((o) => o.escalation_level === 1);
  const userDetail = primaryOncall
    ? await fetchUserDetail(ctx, primaryOncall.user.id)
    : null;

  // t3: group oncall slots
  const oncallSlots = groupOncallSlots(oncallsData.oncalls);

  // t4: enrich with user data
  const enrichedOncalls = enrichOncalls(oncallSlots, userDetail?.user ?? null);

  // t5: compute rotation changes (HANDOFF only)
  const rotationChanges =
    params.mode === "HANDOFF"
      ? computeRotationChanges(scheduleData?.schedule ?? null, sinceTs, untilTs)
      : [];

  // Format output
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const total = enrichedOncalls.length;
  const shown = enrichedOncalls.slice(0, maxResults);

  const contactHeaders = ["Level", "Name", "Email", "Time Zone", "Phone", "Schedule", "On-Call Until"];
  const contactRows: Record<string, string>[] = shown.map((o) => ({
    "Level": String(o.escalation_level),
    "Name": o.user_name,
    "Email": o.user_email,
    "Time Zone": o.time_zone,
    "Phone": o.contact_phone ?? "N/A",
    "Schedule": o.schedule_name,
    "On-Call Until": o.end || "No expiry",
  }));

  const policyKV = formatPolicyKV(policyDetail, policyRules);

  let rotationSection = "";
  if (params.mode === "HANDOFF") {
    if (rotationChanges.length > 0) {
      const rotHeaders = ["Change Time", "Outgoing Responder", "Incoming Responder", "Schedule"];
      const rotRows: Record<string, string>[] = rotationChanges.map((rc) => ({
        "Change Time": rc.change_time,
        "Outgoing Responder": rc.outgoing_user.name,
        "Incoming Responder": rc.incoming_user.name,
        "Schedule": rc.schedule_name,
      }));
      rotationSection = `\n\n## Upcoming Rotation Changes\n\n${formatCSV(rotHeaders, rotRows)}`;
    } else {
      rotationSection =
        "\n\n## Upcoming Rotation Changes\n\nNo rotation changes detected in the specified window.";
    }
  }

  const contextLine = `On-call resolver for policy '${policyDetail.name}' | Mode: ${params.mode} | ${total} on-call slot(s) found`;
  const content = `${contextLine}\n\n## On-Call Contacts\n\n${formatCSV(contactHeaders, contactRows)}\n\n## Escalation Policy\n\n${policyKV}${rotationSection}`;

  const { content: trimmed, pagination } = enforceTokenBudget(
    content,
    budget,
    total,
    shown.length,
    0,
  );

  // Hints
  const hints: string[] = [
    "On-call resolution via /oncalls reflects active overrides. Schedule overrides take precedence over base rotation layers.",
    "Escalation levels start at 1 (primary on-call). Higher levels are notified only if lower levels do not acknowledge within the escalation delay.",
    "INCIDENT mode returns who is currently on-call. HANDOFF mode requires 'since' and 'until' to inspect an upcoming shift boundary window.",
  ];
  if (oncallSlots.length === 0) {
    hints.push(
      "No on-call entries found for this escalation policy in the specified time window. Verify the schedule has active rotation layers and no coverage gaps.",
    );
  }
  if (params.mode === "HANDOFF" && rotationChanges.length === 0) {
    hints.push(
      `No rotation changes detected in the specified handoff window [${sinceTs} to ${untilTs}]. The current on-call responder will continue with no handoff transition.`,
    );
  }
  if (oncallSlots.some((s) => !s.end)) {
    hints.push(
      "One or more on-call slots have no end time. This indicates an open-ended override or manually assigned coverage with no expiry.",
    );
  }
  if (oncallSlots.length > 1) {
    hints.push(
      `${total} escalation levels are active. Level 1 is the primary responder; higher levels serve as escalation fallbacks.`,
    );
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable.`);
  }

  return { content: trimmed, hints, pagination };
};

void OncallContactResolverInput;

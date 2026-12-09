// aws_iam_policy_overprivilege_scan — orchestration (list → parse → join entities/inline/Access Advisor → model → envelope).
import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import { ToolExecutionError } from "@hugr/kernel/formatter";
import {
  DegradedTracker, accountFromArn, classifyError, buildEnvelope, injectSkill, mapLimit, memoryKey, pointOnset, recallAndPersist, renderEnvelope,
  resolveMemoryStore, resolveRetryPolicy, summarizeOnset, type JoinEdge,
} from "@hugr-datadog/shared/protocol";
import type { IAMProvider } from "../../adapter/client.js";
import { PolicyOverprivilegeScanInput, type PolicyOverprivilegeScanParams } from "./schema.js";
import { accountSummary, getDefaultVersion, lastAccessed, listEntities, listInline, listPolicies } from "./fetchers.js";
import { ESCALATION_PATHS, grantAllows, parseDocument } from "./analyze.js";
import { describeModel, universe, type CostCtx } from "./blast.js";
import { accountBlast, buildReport, crossPolicyEscalations, makeDoc } from "./build.js";
import { accountRisk, buildNextActions } from "./actions.js";
import { skill } from "./skill.js";
import { meta } from "./meta.js";
import { WILDCARD_TYPES, type IamScanFindings, type PolicyDoc, type PolicyReport } from "./types.js";

const ESC_ACTIONS = [...new Set(ESCALATION_PATHS.flatMap((p) => p.all))];
const safeParse = (raw: string, onErr: () => void) => {
  try {
    return parseDocument(raw);
  } catch {
    onErr();
    return [];
  }
};

export const policyOverprivilegeScanHandler = async (rawParams: PolicyOverprivilegeScanParams, ctx: ToolContext<IAMProvider>): Promise<ToolResult> => {
  const parsed = PolicyOverprivilegeScanInput.safeParse(rawParams ?? {});
  if (!parsed.success) throw new ToolExecutionError("invalid_params", `Invalid input: ${parsed.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}`, "See the tool schema for valid ranges.");
  const p = parsed.data;
  const nowMs = ctx.clock?.now() ?? Date.now();
  const retry = resolveRetryPolicy(ctx.env);
  const tracker = new DegradedTracker();
  const iam = ctx.provider.iam;

  // 1) anchors
  const [pol, inline, summary] = await Promise.all([
    tracker.attempt("iam.ListPolicies", () => listPolicies(iam, p.scope, p.only_attached, p.limit, retry), { penalty: p.include_inline ? 0.5 : 0.9, impact: "managed policies not scanned", count: (r) => (r as { items: unknown[] }).items.length }),
    p.include_inline
      ? tracker.attempt("iam.inline_policies", () => listInline(iam, p.max_principals_inline, retry), { penalty: 0.15, impact: "inline user/role policies not scanned", count: (r) => (r as { docs: unknown[] }).docs.length })
      : Promise.resolve(tracker.skip("iam.inline_policies", "not_configured", "include_inline=false", "inline user/role policies not scanned", 0.1)).then(() => undefined),
    tracker.attempt("iam.GetAccountSummary", () => accountSummary(iam, retry), { penalty: 0.02, impact: "account principal totals unknown", count: () => 1 }),
  ]);
  if (pol?.truncated) tracker.partial("iam.ListPolicies", `stopped at limit=${p.limit}`, "policies beyond the limit not scanned", 0.1);
  if (inline?.truncated) tracker.partial("iam.inline_policies", `inline scan capped at ${p.max_principals_inline} principals`, "remaining principals' inline policies not scanned", 0.05);
  if (inline && inline.failures) tracker.partial("iam.inline_policies", `${inline.failures} principal(s) failed to list/get inline policies`, "some inline policies missing", 0.03);

  // 2) managed documents
  let parseErrors = 0;
  const docs: PolicyDoc[] = [];
  const managed = pol?.items ?? [];
  const versions = await mapLimit(managed, 5, (pl) => getDefaultVersion(iam, pl, retry));
  if (versions.errors.length) tracker.partial("iam.GetPolicyVersion", `${versions.errors.length}/${managed.length} policy documents unreadable`, "those policies not analyzed", Math.min(0.3, 0.3 * (versions.errors.length / Math.max(1, managed.length))));
  managed.forEach((pl, i) => {
    const v = versions.results[i];
    if (v) docs.push(makeDoc("managed", pl.Arn ?? "", pl.PolicyName ?? "", safeParse(v.document, () => parseErrors++), v.created, { users: [], roles: [], groups: [] }));
  });
  // entities only where it matters: flagged or escalation-relevant policies
  const needEntities = docs.filter((d) => d.findings.length || d.grants.some((g) => ESC_ACTIONS.some((a) => grantAllows(g, a))));
  const ents = await mapLimit(needEntities, 5, (d) => listEntities(iam, d.id, retry));
  needEntities.forEach((d, i) => (d.principals = ents.results[i] ?? d.principals));
  if (ents.errors.length) {
    const why = `${ents.errors.length}/${needEntities.length} entity lookups failed`;
    if (ents.errors.length === needEntities.length) tracker.skip("iam.ListEntitiesForPolicy", classifyError(ents.errors[0]).code, why, "attached principals unknown → blast radius understated ($0 for unjoined policies)", 0.15);
    else tracker.partial("iam.ListEntitiesForPolicy", why, "some attached principals unknown → blast radius understated", 0.05);
  }
  for (const d of inline?.docs ?? []) {
    const principals = d.principalType === "role" ? { users: [], roles: [d.principalName], groups: [] } : { users: [d.principalName], roles: [], groups: [] };
    docs.push(makeDoc("inline", `${d.principalArn}#inline:${d.policyName}`, d.policyName, safeParse(d.document, () => parseErrors++), null, principals));
  }
  if (parseErrors) tracker.partial("policy_documents", `${parseErrors} document(s) failed to parse`, "those documents not analyzed", 0.05);

  if (!pol && !inline) {
    const confidence = tracker.confidence(0.1);
    const env = buildEnvelope({
      tool: meta.name, nowMs, scope: { account: null, scope: p.scope, managed_scanned: 0, inline_scanned: 0 },
      decision: { verdict: "inconclusive", headline: `INCONCLUSIVE — no IAM policies could be read (${tracker.entries[0]?.code ?? "error"}), confidence ${confidence}`, score: 0, score_semantics: "account IAM risk 0-100 (not computed)", confidence, counts: { wildcard_policies: 0 }, rationale: tracker.entries.map((e) => `${e.source}: ${e.reason}`) },
      onset: summarizeOnset([], "not computed", nowMs), join: { keys: ["PolicyArn"], edges: [], correlations: [] },
      memory: { key: memoryKey(meta.name, undefined, "global", p.scope), store: "n/a", previous_run_at: null, runs_seen: 0, trend: "unknown", deltas: {}, baseline: null, new_items: [], resolved_items: [], persisted: false },
      impact: { summary: "unknown — no policy source readable", affected_count: 0, affected_resources: [], blast_radius: {}, estimated_cost_usd: null, cost_model: null },
      next_actions: [{ rank: 1, priority: "high", action: "Grant iam:ListPolicies, iam:GetPolicyVersion, iam:ListEntitiesForPolicy (e.g. SecurityAudit managed policy) and re-run", why: "nothing could be scanned", command: "aws iam list-policies --scope Local --only-attached --max-items 5", api_call: "iam:ListPolicies", mutating: false }],
      skill: injectSkill(skill, "inconclusive", []), findings: { policies: [], cross_policy_escalations: [], scanned: { managed: 0, inline: 0, principals_inline_scanned: 0 } } satisfies IamScanFindings, tracker,
    });
    return { content: renderEnvelope(env), hints: [env.decision.headline] };
  }

  // 3) model: reports, cross-policy escalation, blast radius
  const uni = universe(p.resource_inventory);
  const cost: CostCtx = { model: p.cost_model, inventory: p.resource_inventory, assumedServices: new Set() };
  if (!p.resource_inventory) tracker.skip("resource_inventory", "not_configured", "resource_inventory not provided", `resource counts assumed (${p.cost_model.default_resources_per_service}/service) in the $ model`, 0.1);
  const built = docs.map((d) => buildReport(d, uni, cost));
  const reports: PolicyReport[] = built.map((b) => b.report);
  const escalations = crossPolicyEscalations(docs);
  const flagged = reports.filter((r) => r.findings.length > 0);
  const wildcardPolicies = flagged.filter((r) => r.findings.some((f) => WILDCARD_TYPES.includes(f.type)));

  // 4) Access Advisor join (top-K flagged by blast radius)
  if (p.include_access_advisor && flagged.length && p.access_advisor_max_targets > 0) {
    const targets = flagged.filter((r) => r.weight >= 0.3).sort((a, b) => b.blast_radius_usd - a.blast_radius_usd || b.weight - a.weight).slice(0, p.access_advisor_max_targets);
    const pollMs = Number(ctx.env?.["HUGR_IAM_AA_POLL_MS"] ?? 2_000);
    const cutoff = nowMs - p.unused_days * 86_400_000;
    const aa = await mapLimit(targets, 3, (r) => lastAccessed(iam, r.kind === "managed" ? r.id : r.id.split("#inline:")[0]!, { attempts: p.access_advisor_poll_attempts, delayMs: Number.isFinite(pollMs) ? pollMs : 2_000, sleep: retry.sleep }, retry));
    targets.forEach((r, i) => {
      const res = aa.results[i];
      if (!res) return void (r.access_advisor = { granted: 0, used: [], unused: [], unused_count: 0, status: "failed" });
      const used = res.filter((s) => s.lastAuthenticated && Date.parse(s.lastAuthenticated) >= cutoff).map((s) => s.service).sort();
      const unused = res.filter((s) => !used.includes(s.service)).map((s) => s.service).sort();
      r.access_advisor = { granted: res.length, used, unused: unused.slice(0, 30), unused_count: unused.length, status: "ok" };
    });
    if (aa.errors.length === targets.length) tracker.skip("iam.AccessAdvisor", "upstream_error", `${aa.errors.length}/${targets.length} Access Advisor jobs failed (${String((aa.errors[0] as Error)?.name ?? "error")})`, "unused-permission evidence missing", 0.08);
    else if (aa.errors.length) tracker.partial("iam.AccessAdvisor", `${aa.errors.length}/${targets.length} Access Advisor jobs failed`, "unused-permission evidence partial", 0.03);
  } else if (!p.include_access_advisor) tracker.skip("iam.AccessAdvisor", "not_configured", "include_access_advisor=false", "unused-permission evidence missing", 0.05);

  const blast = accountBlast(built.filter((b) => b.report.findings.length).map((b) => b.reach), uni, escalations.length, cost);
  const score = accountRisk(flagged, escalations.length);
  const fixedAll = new Set(flagged.filter((r) => r.weight >= 0.3).slice(0, 6).map((r) => r.id));
  const residual = accountRisk(flagged, 0, fixedAll);
  const critical = flagged.filter((r) => r.severity === "critical" && r.principals.arns.length).length;
  const escPolicies = flagged.filter((r) => r.findings.some((f) => f.type === "privilege_escalation")).length;
  const principals = new Set([...flagged.filter((r) => r.weight >= 0.3).flatMap((r) => r.principals.arns), ...escalations.map((e) => e.principal)]);
  const unusedServices = reports.reduce((a, r) => a + (r.access_advisor?.unused_count ?? 0), 0);
  const verdict = critical > 0 || escalations.length ? "critical_overprivilege" : flagged.some((r) => r.weight >= 0.3) ? "overprivileged" : "least_privilege";

  // 5) memory + onset
  const account = accountFromArn(managed.find((m) => accountFromArn(m.Arn))?.Arn) ?? accountFromArn(inline?.docs[0]?.principalArn) ?? null;
  const items = flagged.flatMap((r) => [...new Set(r.findings.map((f) => `${r.id}#${f.type}`))]).concat(escalations.map((e) => `${e.principal}#cross_policy`));
  const mem = await recallAndPersist(resolveMemoryStore(ctx.env), { tool: meta.name, key: memoryKey(meta.name, account, "global", p.scope), nowIso: new Date(nowMs).toISOString(), metrics: { risk_score: score, wildcard_policies: wildcardPolicies.length, critical_policies: critical, blast_radius_usd: blast.usd, escalation_paths: escPolicies + escalations.length, principals_exposed: principals.size, unused_services: unusedServices }, items, primaryMetric: "risk_score", higherIsWorse: true }, tracker);
  const dated = wildcardPolicies.filter((r) => r.wildcard_since && r.weight >= 0.3);
  const onset = dated.length
    ? summarizeOnset(dated.map((r) => pointOnset(`wildcard_since:${r.name}`, "iam.GetPolicyVersion", Date.parse(r.wildcard_since!), true)), "CreateDate of the default policy version carrying the over-privileged statement", nowMs)
    : summarizeOnset(items.map((i) => pointOnset(`first_seen:${i}`, "memory", Date.parse(mem.firstSeen[i] ?? new Date(nowMs).toISOString()), true)), "earliest first-seen of an open finding (tool memory; inline policies carry no version dates)", nowMs);

  // 6) envelope
  const confidence = tracker.confidence(0.92);
  const usd = `$${blast.usd.toLocaleString("en-US")}`;
  const headline = `${wildcardPolicies.length} policies with wildcards (${critical} critical, ${escPolicies + escalations.length} privilege-escalation paths) — blast radius ${usd} (model) across ${principals.size} principals / ${blast.services.length} services, risk ${score}/100, confidence ${confidence}`;
  const entityMatched = needEntities.filter((d) => principalCount(d) > 0).length;
  const edges: JoinEdge[] = [
    { left: "iam.policies", right: "iam.policy_versions", key: "PolicyArn + DefaultVersionId", matched: managed.length - versions.errors.length, unmatched: versions.errors.length, status: pol ? (versions.errors.length ? "partial" : "joined") : "skipped" },
    { left: "iam.policies", right: "iam.entities", key: "PolicyArn", matched: entityMatched, unmatched: needEntities.length - entityMatched, status: needEntities.length ? (ents.errors.length ? "partial" : "joined") : "skipped" },
    { left: "iam.principals", right: "iam.inline_policies", key: "RoleName/UserName", matched: inline?.docs.length ?? 0, unmatched: 0, status: inline ? "joined" : "skipped" },
    { left: "iam.flagged_policies", right: "iam.access_advisor", key: "PolicyArn | PrincipalArn → ServiceNamespace", matched: reports.filter((r) => r.access_advisor?.status === "ok").length, unmatched: reports.filter((r) => r.access_advisor?.status === "failed").length, status: reports.some((r) => r.access_advisor?.status === "ok") ? "joined" : "skipped" },
  ];
  const tags = [...new Set(flagged.flatMap((r) => r.findings.map((f) => f.type))), ...(escalations.length ? ["cross_policy"] : []), ...(tracker.has("iam.AccessAdvisor") ? ["access_advisor_missing"] : []), ...(cost.assumedServices.size ? ["inventory_assumed"] : [])];
  const env = buildEnvelope({
    tool: meta.name,
    nowMs,
    scope: { account, scope: p.scope, managed_scanned: managed.length, inline_scanned: inline?.docs.length ?? 0, account_users: summary?.["Users"] ?? null, account_roles: summary?.["Roles"] ?? null },
    decision: {
      verdict, headline, score, score_semantics: "account IAM over-privilege risk 0-100 (noisy-OR of policy weights; lower is better)", confidence,
      counts: { wildcard_policies: wildcardPolicies.length, flagged_policies: flagged.length, critical_policies: critical, escalation_policies: escPolicies, cross_policy_escalations: escalations.length, principals_exposed: principals.size, services_reachable: blast.services.length, blast_radius_usd: blast.usd, residual_risk: residual, unused_services: unusedServices, managed_scanned: managed.length, inline_scanned: inline?.docs.length ?? 0 },
      rationale: [...flagged.sort((a, b) => b.blast_radius_usd - a.blast_radius_usd || b.weight - a.weight).slice(0, 5).map((r) => `${r.name} [${r.kind}] w=${r.weight}: ${r.findings[0]?.detail} → ${r.principals.arns.length} principal(s), $${r.blast_radius_usd.toLocaleString("en-US")}`), ...(p.scope === "Local" ? ["scope=Local: AWS-managed policies (e.g. AdministratorAccess) not evaluated"] : [])],
    },
    onset,
    join: { keys: ["PolicyArn", "RoleName/UserName", "ServiceNamespace"], edges, correlations: reports.filter((r) => r.access_advisor?.status === "ok").slice(0, 10).map((r) => ({ signals: [`policy:${r.name}`, "iam.access_advisor"], relation: "unused_grants", detail: `${r.access_advisor!.unused_count}/${r.access_advisor!.granted} granted services unused in ${p.unused_days}d` })) },
    memory: mem.block,
    impact: {
      summary: `${principals.size} principal(s) can reach ${blast.services.length} service(s) through over-privileged grants; modelled blast radius ${usd}`,
      affected_count: principals.size + flagged.length,
      affected_resources: [...flagged.map((r) => r.id), ...principals].slice(0, 100),
      blast_radius: { principals: principals.size, policies: flagged.length, services: blast.services.length, services_list: blast.services.join(","), blast_radius_usd: blast.usd, expected_annual_loss_usd: flagged.reduce((a, r) => a + r.expected_annual_loss_usd, 0), residual_risk_after_top_fixes: residual },
      estimated_cost_usd: blast.usd,
      cost_model: describeModel(cost),
    },
    next_actions: buildNextActions(reports, escalations, account),
    skill: injectSkill(skill, verdict, tags),
    findings: { policies: [...flagged, ...reports.filter((r) => !r.findings.length).slice(0, 20)], cross_policy_escalations: escalations, scanned: { managed: managed.length, inline: inline?.docs.length ?? 0, principals_inline_scanned: inline?.principals ?? 0 } } satisfies IamScanFindings,
    tracker,
  });
  return { content: renderEnvelope(env), hints: [headline, ...env.next_actions.slice(0, 2).map((a) => `next: ${a.action}`)] };
};

function principalCount(d: PolicyDoc): number {
  return d.principals.users.length + d.principals.roles.length + d.principals.groups.length;
}

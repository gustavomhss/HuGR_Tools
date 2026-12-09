import { describe, it, expect, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { mockClient } from "aws-sdk-client-mock";
import {
  IAMClient, ListPoliciesCommand, GetPolicyVersionCommand, ListEntitiesForPolicyCommand, ListRolesCommand, ListUsersCommand,
  ListRolePoliciesCommand, ListUserPoliciesCommand, GetRolePolicyCommand, GetAccountSummaryCommand,
  GenerateServiceLastAccessedDetailsCommand, GetServiceLastAccessedDetailsCommand,
} from "@aws-sdk/client-iam";
import { InMemoryMemoryStore, extractEnvelope, allSkillRules } from "@hugr-datadog/shared/protocol";
import { policyOverprivilegeScanHandler } from "./handler.js";
import { analyzeGrants, parseDocument, escalationPaths } from "./analyze.js";
import { meta } from "./meta.js";
import { skill } from "./skill.js";

const NOW = Date.parse("2026-12-08T18:00:00Z");
const ACCT = "123456789012";
const iamMock = mockClient(IAMClient);
const arn = (n: string) => `arn:aws:iam::${ACCT}:policy/${n}`;
const enc = (doc: object) => encodeURIComponent(JSON.stringify(doc));

const POLICIES: Record<string, { doc: object; created: string; entities: { users?: string[]; roles?: string[]; groups?: string[] } }> = {
  AdminAll: { doc: { Version: "2012-10-17", Statement: [{ Effect: "Allow", Action: "*", Resource: "*" }] }, created: "2026-10-01T09:00:00Z", entities: { roles: ["ci-deployer"] } },
  S3Full: { doc: { Statement: [{ Effect: "Allow", Action: "s3:*", Resource: "*" }] }, created: "2026-11-15T12:00:00Z", entities: { users: ["alice"], groups: ["devs"] } },
  PassRoleRun: { doc: { Statement: [{ Sid: "Esc", Effect: "Allow", Action: ["iam:PassRole", "ec2:RunInstances"], Resource: "*" }] }, created: "2026-11-20T00:00:00Z", entities: { roles: ["builder"] } },
  ReadOnlyLogs: { doc: { Statement: [{ Effect: "Allow", Action: ["logs:Describe*", "logs:Get*"], Resource: `arn:aws:logs:us-east-1:${ACCT}:log-group:/app/*` }] }, created: "2026-09-01T00:00:00Z", entities: { roles: ["reader"] } },
  LambdaCreate: { doc: { Statement: [{ Effect: "Allow", Action: ["lambda:CreateFunction", "lambda:InvokeFunction"], Resource: `arn:aws:lambda:us-east-1:${ACCT}:function:app-*` }] }, created: "2026-08-01T00:00:00Z", entities: { roles: ["app"] } },
  PassRoleOnly: { doc: { Statement: [{ Effect: "Allow", Action: "iam:PassRole", Resource: `arn:aws:iam::${ACCT}:role/app-exec` }] }, created: "2026-08-01T00:00:00Z", entities: { roles: ["app"] } },
  DenyAll: { doc: { Statement: [{ Effect: "Deny", Action: "*", Resource: "*" }] }, created: "2026-01-01T00:00:00Z", entities: { groups: ["quarantine"] } },
};

function setup(opts: { entitiesDenied?: boolean; aaFails?: boolean; inlineDenied?: boolean; only?: string[] } = {}) {
  const names = opts.only ?? Object.keys(POLICIES);
  iamMock.on(ListPoliciesCommand).resolves({ Policies: names.map((n) => ({ PolicyName: n, Arn: arn(n), DefaultVersionId: "v3" })), IsTruncated: false });
  for (const n of names) {
    const p = POLICIES[n]!;
    iamMock.on(GetPolicyVersionCommand, { PolicyArn: arn(n) }).resolves({ PolicyVersion: { Document: enc(p.doc), CreateDate: new Date(p.created), VersionId: "v3", IsDefaultVersion: true } });
    if (opts.entitiesDenied) iamMock.on(ListEntitiesForPolicyCommand, { PolicyArn: arn(n) }).rejects(Object.assign(new Error("not authorized to perform iam:ListEntitiesForPolicy"), { name: "AccessDenied" }));
    else iamMock.on(ListEntitiesForPolicyCommand, { PolicyArn: arn(n) }).resolves({ PolicyUsers: (p.entities.users ?? []).map((UserName) => ({ UserName })), PolicyRoles: (p.entities.roles ?? []).map((RoleName) => ({ RoleName })), PolicyGroups: (p.entities.groups ?? []).map((GroupName) => ({ GroupName })), IsTruncated: false });
  }
  if (opts.inlineDenied) iamMock.on(ListRolesCommand).rejects(Object.assign(new Error("AccessDenied"), { name: "AccessDenied" }));
  else iamMock.on(ListRolesCommand).resolves({ Roles: ["ci-deployer", "builder", "app"].map((r) => ({ RoleName: r, Arn: `arn:aws:iam::${ACCT}:role/${r}`, Path: "/", RoleId: r, CreateDate: new Date() })), IsTruncated: false });
  iamMock.on(ListUsersCommand).resolves({ Users: [{ UserName: "alice", Arn: `arn:aws:iam::${ACCT}:user/alice`, Path: "/", UserId: "a", CreateDate: new Date() }], IsTruncated: false });
  iamMock.on(ListRolePoliciesCommand).resolves({ PolicyNames: [] });
  iamMock.on(ListRolePoliciesCommand, { RoleName: "ci-deployer" }).resolves({ PolicyNames: ["extra"] });
  iamMock.on(ListUserPoliciesCommand).resolves({ PolicyNames: [] });
  iamMock.on(GetRolePolicyCommand, { RoleName: "ci-deployer", PolicyName: "extra" }).resolves({ RoleName: "ci-deployer", PolicyName: "extra", PolicyDocument: enc({ Statement: [{ Effect: "Allow", NotAction: ["iam:*", "organizations:*"], Resource: "*" }] }) });
  iamMock.on(GetAccountSummaryCommand).resolves({ SummaryMap: { Users: 1, Roles: 3 } });
  if (opts.aaFails) iamMock.on(GenerateServiceLastAccessedDetailsCommand).rejects(Object.assign(new Error("Rate exceeded"), { name: "Throttling" }));
  else {
    iamMock.on(GenerateServiceLastAccessedDetailsCommand).resolves({ JobId: "job-1" });
    iamMock.on(GetServiceLastAccessedDetailsCommand).resolvesOnce({ JobStatus: "IN_PROGRESS", ServicesLastAccessed: [], JobCreationDate: new Date() }).resolves({
      JobStatus: "COMPLETED", JobCreationDate: new Date(), ServicesLastAccessed: [
        { ServiceName: "Amazon S3", ServiceNamespace: "s3", LastAuthenticated: new Date(NOW - 3 * 86_400_000) },
        { ServiceName: "Amazon EC2", ServiceNamespace: "ec2" },
        { ServiceName: "DynamoDB", ServiceNamespace: "dynamodb", LastAuthenticated: new Date(NOW - 200 * 86_400_000) },
      ],
    });
  }
}

function ctx(store = new InMemoryMemoryStore()) {
  return { provider: { iam: new IAMClient({ region: "us-east-1" }) }, user: { id: "u", tier: "enterprise" }, clock: { now: () => NOW }, env: { HUGR_MEMORY_STORE: store, HUGR_AWS_RETRY_BASE_MS: "0", HUGR_IAM_AA_POLL_MS: "0" } } as any; // ToolContext test double
}

describe("aws_iam_policy_overprivilege_scan", () => {
  beforeEach(() => iamMock.reset());

  it("finds wildcards, NotAction, PassRole escalation and a cross-policy escalation; computes $ blast radius from the documented model", async () => {
    setup();
    const res = await policyOverprivilegeScanHandler({ resource_inventory: { s3: 100, ec2: 20, rds: 2, iam: 4, lambda: 30, dynamodb: 5, kms: 3, secretsmanager: 10, eks: 1, ecr: 6 } }, ctx());
    const env = meta.outputSchema.parse(extractEnvelope(res.content));

    expect(env.decision.verdict).toBe("critical_overprivilege");
    expect(env.decision.counts.wildcard_policies).toBe(5); // AdminAll, S3Full, PassRoleRun(Resource *), ReadOnlyLogs(partial), inline extra(NotAction)
    expect(env.decision.counts.critical_policies).toBe(3); // AdminAll, PassRoleRun, inline NotAction
    expect(env.decision.counts.cross_policy_escalations).toBe(1);
    expect(env.findings.cross_policy_escalations[0]).toMatchObject({ principal: "role/app", via_policies: ["LambdaCreate", "PassRoleOnly"] });
    // 3 escalation paths: PassRoleRun, the inline NotAction (still allows lambda:UpdateFunctionCode), role/app cross-policy
    expect(env.decision.headline).toMatch(/^5 policies with wildcards \(3 critical, 3 privilege-escalation paths\) — blast radius \$927,000 \(model\) across 5 principals \/ 10 services/);
    // account blast radius: escalation ⇒ admin-equivalent ⇒ every service, write access
    // s3 100×5000 + ec2 20×2000 + rds 2×20000 + iam 4×25000 + lambda 30×1000 + dynamodb 5×8000 + kms 3×15000 + secretsmanager 10×10000 + eks 1×20000 + ecr 6×2000
    expect(env.decision.counts.blast_radius_usd).toBe(500_000 + 40_000 + 40_000 + 100_000 + 30_000 + 40_000 + 45_000 + 100_000 + 20_000 + 12_000);
    expect(env.impact.estimated_cost_usd).toBe(env.decision.counts.blast_radius_usd);
    expect(env.impact.cost_model?.assumptions.join(" ")).toContain("not a measured loss");
    const s3 = env.findings.policies.find((p) => p.name === "S3Full")!;
    expect(s3.blast_radius_usd).toBe(500_000); // 100 buckets × $5,000, write
    expect(s3.principals).toMatchObject({ users: 1, groups: 1 });
    expect(s3.access_advisor).toMatchObject({ status: "ok", used: ["s3"], unused_count: 2 });
    expect(env.findings.policies.find((p) => p.name === "DenyAll")!.findings).toHaveLength(0); // Deny statements never flagged
    expect(env.onset.first_breach_at).toBe("2026-10-01T09:00:00.000Z"); // AdminAll default version CreateDate
    expect(env.join.edges.find((e) => e.right === "iam.access_advisor")?.status).toBe("joined");
    expect(env.next_actions[0]!.command).toMatch(/create-policy-version --policy-arn arn:aws:iam::123456789012:policy\/(AdminAll|S3Full)/);
    expect(env.next_actions.some((a) => a.command.includes("put-role-permissions-boundary --role-name app"))).toBe(true);
    expect(env.next_actions.some((a) => a.command.includes("put-role-policy --role-name ci-deployer --policy-name extra"))).toBe(true);
    expect(env.skill.rules.some((r) => r.startsWith("Cross-policy escalation"))).toBe(true);
    expect(env.degraded).toHaveLength(0);
    console.log("[fixture:iam]", env.decision.headline);
  });

  it("degraded path: entities denied, inline denied, Access Advisor throttled, no inventory → partial verdict, lower confidence", async () => {
    setup({ entitiesDenied: true, aaFails: true, inlineDenied: true });
    const env = meta.outputSchema.parse(extractEnvelope((await policyOverprivilegeScanHandler({}, ctx())).content));
    const sources = env.degraded.map((d) => d.source);
    expect(sources).toEqual(expect.arrayContaining(["iam.ListEntitiesForPolicy", "iam.inline_policies", "iam.AccessAdvisor", "resource_inventory"]));
    expect(env.degraded.find((d) => d.source === "iam.ListEntitiesForPolicy")!.code).toBe("access_denied");
    expect(env.decision.verdict).toBe("overprivileged"); // cannot prove critical policies are attached
    expect(env.decision.counts.wildcard_policies).toBe(4);
    expect(env.decision.counts.blast_radius_usd).toBe(0); // no attached principals proven
    expect(env.decision.confidence).toBeLessThan(0.6);
    expect(env.impact.cost_model?.assumptions.some((a) => a.includes("ASSUMED"))).toBe(false); // nothing reachable was priced
    expect(env.skill.rules.some((r) => r.startsWith("Access Advisor unavailable"))).toBe(true);
  });

  it("memory: fixing AdminAll on the next run shows it resolved and the trend improving", async () => {
    const store = new InMemoryMemoryStore();
    setup({ only: ["AdminAll", "S3Full"] });
    await policyOverprivilegeScanHandler({ include_inline: false }, ctx(store));
    iamMock.reset();
    setup({ only: ["S3Full"] });
    const env = extractEnvelope((await policyOverprivilegeScanHandler({ include_inline: false }, ctx(store))).content) as any;
    expect(env.memory.runs_seen).toBe(2);
    expect(env.memory.trend).toBe("improving");
    expect(env.memory.resolved_items).toContain(`${arn("AdminAll")}#full_admin`);
    expect(env.memory.deltas.wildcard_policies).toBe(-1);
    expect(env.impact.cost_model.assumptions.some((a: string) => a.includes("ASSUMED"))).toBe(true);
  });

  it("anchor failure returns inconclusive instead of throwing", async () => {
    iamMock.on(ListPoliciesCommand).rejects(Object.assign(new Error("not authorized"), { name: "AccessDenied" }));
    iamMock.on(GetAccountSummaryCommand).resolves({ SummaryMap: {} });
    const env = meta.outputSchema.parse(extractEnvelope((await policyOverprivilegeScanHandler({ include_inline: false }, ctx())).content));
    expect(env.decision.verdict).toBe("inconclusive");
    expect(env.decision.confidence).toBeLessThan(0.1);
  });

  it("analyzer: conditions mitigate, NotAction grants everything else, escalation globs", () => {
    const cond = analyzeGrants(parseDocument(JSON.stringify({ Statement: [{ Effect: "Allow", Action: "*", Resource: "*", Condition: { Bool: { "aws:MultiFactorAuthPresent": "true" } } }] })));
    expect(cond[0]).toMatchObject({ type: "full_admin", weight: 0.6, conditioned: true });
    expect(escalationPaths(parseDocument(JSON.stringify({ Statement: { Effect: "Allow", Action: "iam:Put*", Resource: "*" } })))).toEqual(expect.arrayContaining(["iam:PutRolePolicy", "iam:PutUserPolicy"]));
    expect(escalationPaths(parseDocument(JSON.stringify({ Statement: { Effect: "Allow", NotAction: "s3:*", Resource: "*" } }))).length).toBeGreaterThan(10);
  });

  it("rejects invalid input", async () => {
    await expect(policyOverprivilegeScanHandler({ limit: 0 } as any, ctx())).rejects.toMatchObject({ code: "invalid_params" });
  });

  it("SKILL.md contains every injected rule", () => {
    const md = readFileSync(fileURLToPath(new URL("./SKILL.md", import.meta.url)), "utf8");
    for (const rule of allSkillRules(skill)) expect(md).toContain(rule);
  });
});

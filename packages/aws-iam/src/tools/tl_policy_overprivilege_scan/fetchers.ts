// Provider calls for aws_iam_policy_overprivilege_scan. Read-only (IAM "List"/"Read" access level):
// ListPolicies, GetPolicyVersion, ListEntitiesForPolicy, ListUsers, ListRoles, ListUserPolicies,
// GetUserPolicy, ListRolePolicies, GetRolePolicy, GetAccountSummary,
// GenerateServiceLastAccessedDetails (Read: starts a report job) + GetServiceLastAccessedDetails.
import {
  GenerateServiceLastAccessedDetailsCommand, GetAccountSummaryCommand, GetPolicyVersionCommand, GetRolePolicyCommand, GetServiceLastAccessedDetailsCommand,
  GetUserPolicyCommand, ListEntitiesForPolicyCommand, ListPoliciesCommand, ListRolePoliciesCommand, ListRolesCommand, ListUserPoliciesCommand, ListUsersCommand,
  type IAMClient, type Policy,
} from "@aws-sdk/client-iam";
import { mapLimit, paginate, withAwsRetry, type PageResult, type RetryPolicy } from "@hugr-datadog/shared/protocol";

export async function listPolicies(iam: IAMClient, scope: "Local" | "All", onlyAttached: boolean, limit: number, retry: RetryPolicy): Promise<PageResult<Policy>> {
  const page = await paginate(
    (Marker) => withAwsRetry(() => iam.send(new ListPoliciesCommand({ Scope: scope, OnlyAttached: onlyAttached, MaxItems: Math.min(1_000, limit), Marker })), retry),
    (p) => p.Policies ?? [],
    (p) => (p.IsTruncated ? p.Marker : undefined),
    Math.ceil(limit / Math.min(1_000, limit)) + 1,
  );
  return { ...page, truncated: page.truncated || page.items.length > limit, items: page.items.slice(0, limit) };
}

export async function getDefaultVersion(iam: IAMClient, policy: Policy, retry: RetryPolicy): Promise<{ document: string; created: string | null }> {
  const res = await withAwsRetry(() => iam.send(new GetPolicyVersionCommand({ PolicyArn: policy.Arn!, VersionId: policy.DefaultVersionId ?? "v1" })), retry);
  return { document: res.PolicyVersion?.Document ?? "", created: res.PolicyVersion?.CreateDate ? new Date(res.PolicyVersion.CreateDate).toISOString() : null };
}

export async function listEntities(iam: IAMClient, arn: string, retry: RetryPolicy): Promise<{ users: string[]; roles: string[]; groups: string[] }> {
  const out = { users: [] as string[], roles: [] as string[], groups: [] as string[] };
  await paginate(
    (Marker) => withAwsRetry(() => iam.send(new ListEntitiesForPolicyCommand({ PolicyArn: arn, Marker })), retry),
    (p) => {
      out.users.push(...(p.PolicyUsers ?? []).map((u) => u.UserName ?? "").filter(Boolean));
      out.roles.push(...(p.PolicyRoles ?? []).map((r) => r.RoleName ?? "").filter(Boolean));
      out.groups.push(...(p.PolicyGroups ?? []).map((g) => g.GroupName ?? "").filter(Boolean));
      return [];
    },
    (p) => (p.IsTruncated ? p.Marker : undefined),
    20,
  );
  return out;
}

export interface InlineDoc {
  principalArn: string;
  principalName: string;
  principalType: "user" | "role";
  policyName: string;
  document: string;
}

/** Inline policies for up to `maxPrincipals` users + roles (roles first: workloads hold most standing access). */
export async function listInline(iam: IAMClient, maxPrincipals: number, retry: RetryPolicy): Promise<{ docs: InlineDoc[]; principals: number; truncated: boolean; failures: number }> {
  if (maxPrincipals === 0) return { docs: [], principals: 0, truncated: false, failures: 0 };
  const roles = await paginate((Marker) => withAwsRetry(() => iam.send(new ListRolesCommand({ Marker, MaxItems: 1_000 })), retry), (p) => p.Roles ?? [], (p) => (p.IsTruncated ? p.Marker : undefined), 10);
  const users = await paginate((Marker) => withAwsRetry(() => iam.send(new ListUsersCommand({ Marker, MaxItems: 1_000 })), retry), (p) => p.Users ?? [], (p) => (p.IsTruncated ? p.Marker : undefined), 10);
  const principals = [
    ...roles.items.filter((r) => !(r.Path ?? "").startsWith("/aws-service-role/")).map((r) => ({ type: "role" as const, name: r.RoleName ?? "", arn: r.Arn ?? "" })),
    ...users.items.map((u) => ({ type: "user" as const, name: u.UserName ?? "", arn: u.Arn ?? "" })),
  ];
  const chosen = principals.slice(0, maxPrincipals);
  const docs: InlineDoc[] = [];
  const { errors } = await mapLimit(chosen, 5, async (pr) => {
    const names =
      pr.type === "role"
        ? (await paginate((Marker) => withAwsRetry(() => iam.send(new ListRolePoliciesCommand({ RoleName: pr.name, Marker })), retry), (p) => p.PolicyNames ?? [], (p) => (p.IsTruncated ? p.Marker : undefined), 5)).items
        : (await paginate((Marker) => withAwsRetry(() => iam.send(new ListUserPoliciesCommand({ UserName: pr.name, Marker })), retry), (p) => p.PolicyNames ?? [], (p) => (p.IsTruncated ? p.Marker : undefined), 5)).items;
    for (const policyName of names) {
      const document =
        pr.type === "role"
          ? (await withAwsRetry(() => iam.send(new GetRolePolicyCommand({ RoleName: pr.name, PolicyName: policyName })), retry)).PolicyDocument
          : (await withAwsRetry(() => iam.send(new GetUserPolicyCommand({ UserName: pr.name, PolicyName: policyName })), retry)).PolicyDocument;
      docs.push({ principalArn: pr.arn, principalName: pr.name, principalType: pr.type, policyName, document: document ?? "" });
    }
  });
  return { docs, principals: chosen.length, truncated: principals.length > chosen.length || roles.truncated || users.truncated, failures: errors.length };
}

export async function accountSummary(iam: IAMClient, retry: RetryPolicy): Promise<Record<string, number>> {
  const res = await withAwsRetry(() => iam.send(new GetAccountSummaryCommand({})), retry);
  return (res.SummaryMap ?? {}) as Record<string, number>;
}

export interface LastAccessed {
  service: string;
  lastAuthenticated: string | null;
}

/** Access Advisor: generate + poll until COMPLETED. Throws on FAILED / poll exhaustion (→ degraded). */
export async function lastAccessed(iam: IAMClient, arn: string, poll: { attempts: number; delayMs: number; sleep: (ms: number) => Promise<void> }, retry: RetryPolicy): Promise<LastAccessed[]> {
  const job = await withAwsRetry(() => iam.send(new GenerateServiceLastAccessedDetailsCommand({ Arn: arn, Granularity: "SERVICE_LEVEL" })), retry);
  if (!job.JobId) throw new Error("GenerateServiceLastAccessedDetails returned no JobId");
  for (let i = 0; i < poll.attempts; i++) {
    const res = await withAwsRetry(() => iam.send(new GetServiceLastAccessedDetailsCommand({ JobId: job.JobId!, MaxItems: 1_000 })), retry);
    if (res.JobStatus === "COMPLETED") {
      return (res.ServicesLastAccessed ?? []).map((s) => ({ service: String(s.ServiceNamespace ?? "").toLowerCase(), lastAuthenticated: s.LastAuthenticated ? new Date(s.LastAuthenticated).toISOString() : null }));
    }
    if (res.JobStatus === "FAILED") throw new Error(`Access Advisor job failed: ${res.Error?.Code ?? "unknown"}`);
    await poll.sleep(poll.delayMs);
  }
  throw new Error(`Access Advisor timeout after ${poll.attempts} polls`);
}

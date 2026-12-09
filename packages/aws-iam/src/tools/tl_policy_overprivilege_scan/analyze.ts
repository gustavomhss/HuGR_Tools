// Statement analysis: wildcards, NotAction/NotResource, privilege-escalation combos.
import type { FindingType, Grant, Sev, StatementFinding } from "./types.js";

const SENSITIVE_SERVICES = new Set(["iam", "sts", "organizations", "kms", "secretsmanager", "s3", "ec2", "lambda", "rds", "dynamodb", "cloudtrail", "ssm", "ecr", "eks", "cloudformation"]);
const CRITICAL_SERVICES = new Set(["iam", "sts", "organizations"]);
const READ_VERB = /^(Get|List|Describe|BatchGet|Head|View|Search|Lookup|Query|Scan)/;

export const ESCALATION_PATHS: Array<{ id: string; all: string[] }> = [
  { id: "iam:CreatePolicyVersion", all: ["iam:CreatePolicyVersion"] },
  { id: "iam:SetDefaultPolicyVersion", all: ["iam:SetDefaultPolicyVersion"] },
  { id: "iam:AttachUserPolicy", all: ["iam:AttachUserPolicy"] },
  { id: "iam:AttachRolePolicy", all: ["iam:AttachRolePolicy"] },
  { id: "iam:AttachGroupPolicy", all: ["iam:AttachGroupPolicy"] },
  { id: "iam:PutUserPolicy", all: ["iam:PutUserPolicy"] },
  { id: "iam:PutRolePolicy", all: ["iam:PutRolePolicy"] },
  { id: "iam:PutGroupPolicy", all: ["iam:PutGroupPolicy"] },
  { id: "iam:CreateAccessKey", all: ["iam:CreateAccessKey"] },
  { id: "iam:CreateLoginProfile", all: ["iam:CreateLoginProfile"] },
  { id: "iam:UpdateLoginProfile", all: ["iam:UpdateLoginProfile"] },
  { id: "iam:AddUserToGroup", all: ["iam:AddUserToGroup"] },
  { id: "iam:UpdateAssumeRolePolicy+sts:AssumeRole", all: ["iam:UpdateAssumeRolePolicy", "sts:AssumeRole"] },
  { id: "iam:PassRole+ec2:RunInstances", all: ["iam:PassRole", "ec2:RunInstances"] },
  { id: "iam:PassRole+lambda:CreateFunction+InvokeFunction", all: ["iam:PassRole", "lambda:CreateFunction", "lambda:InvokeFunction"] },
  { id: "iam:PassRole+lambda:CreateFunction+CreateEventSourceMapping", all: ["iam:PassRole", "lambda:CreateFunction", "lambda:CreateEventSourceMapping"] },
  { id: "iam:PassRole+cloudformation:CreateStack", all: ["iam:PassRole", "cloudformation:CreateStack"] },
  { id: "iam:PassRole+glue:CreateDevEndpoint", all: ["iam:PassRole", "glue:CreateDevEndpoint"] },
  { id: "iam:PassRole+ecs:RunTask", all: ["iam:PassRole", "ecs:RegisterTaskDefinition", "ecs:RunTask"] },
  { id: "iam:PassRole+sagemaker:CreateNotebookInstance", all: ["iam:PassRole", "sagemaker:CreateNotebookInstance"] },
  { id: "iam:PassRole+datapipeline:CreatePipeline", all: ["iam:PassRole", "datapipeline:CreatePipeline"] },
  { id: "lambda:UpdateFunctionCode", all: ["lambda:UpdateFunctionCode"] },
];

const arr = (v: unknown): string[] => (v === undefined || v === null ? [] : Array.isArray(v) ? v.map(String) : [String(v)]);
const globRe = new Map<string, RegExp>();
export function actionMatches(pattern: string, action: string): boolean {
  let re = globRe.get(pattern);
  if (!re) {
    re = new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".")}$`, "i");
    globRe.set(pattern, re);
  }
  return re.test(action);
}

export function grantAllows(g: Grant, action: string): boolean {
  if (g.notActions) return !g.notActions.some((p) => actionMatches(p, action));
  return g.actions.some((p) => actionMatches(p, action));
}

/** Escalation paths fully granted by a set of grants (Allow only). */
export function escalationPaths(grants: Grant[]): string[] {
  return ESCALATION_PATHS.filter((p) => p.all.every((a) => grants.some((g) => grantAllows(g, a)))).map((p) => p.id);
}

/** Parse a (possibly URL-encoded) policy document into Allow grants. */
export function parseDocument(raw: string | undefined): Grant[] {
  if (!raw) return [];
  let text = raw;
  try {
    text = decodeURIComponent(raw);
  } catch {
    /* already decoded */
  }
  const doc = JSON.parse(text) as { Statement?: unknown };
  const stmts = (Array.isArray(doc.Statement) ? doc.Statement : doc.Statement ? [doc.Statement] : []) as Array<Record<string, unknown>>;
  return stmts
    .map((s, idx) => ({ s, idx }))
    .filter(({ s }) => String(s["Effect"] ?? "") === "Allow")
    .map(({ s, idx }) => ({
      idx,
      actions: arr(s["Action"]),
      notActions: s["NotAction"] !== undefined ? arr(s["NotAction"]) : null,
      resources: s["NotResource"] !== undefined ? arr(s["NotResource"]) : arr(s["Resource"]),
      notResources: s["NotResource"] !== undefined,
      conditioned: !!s["Condition"] && Object.keys(s["Condition"] as object).length > 0,
      sid: s["Sid"] ? String(s["Sid"]) : null,
    }));
}

const sevOf = (w: number): Sev => (w >= 0.85 ? "critical" : w >= 0.6 ? "high" : w >= 0.3 ? "medium" : "low");

export function analyzeGrants(grants: Grant[]): StatementFinding[] {
  const out: StatementFinding[] = [];
  const add = (g: Grant, type: FindingType, weight: number, detail: string, actions: string[]) => {
    const w = Math.round((g.conditioned ? weight * 0.6 : weight) * 100) / 100;
    out.push({ type, severity: sevOf(w), weight: w, detail: g.conditioned ? `${detail} (mitigated by Condition)` : detail, sid: g.sid, stmt: g.idx, actions: actions.slice(0, 20), conditioned: g.conditioned });
  };
  let fullAdmin = false;
  for (const g of grants) {
    const resStar = !g.notResources && g.resources.includes("*");
    if (g.notActions) {
      add(g, "not_action", resStar ? 0.85 : 0.6, `Allow + NotAction [${g.notActions.slice(0, 5).join(", ")}] grants every other action${resStar ? " on *" : ""}`, ["*"]);
      continue;
    }
    if (g.actions.includes("*")) {
      if (resStar) {
        fullAdmin = true;
        add(g, "full_admin", 1, 'Action "*" on Resource "*" (full administrator)', ["*"]);
      } else add(g, "action_wildcard", 0.8, `Action "*" on ${g.resources.slice(0, 3).join(", ")}`, ["*"]);
      continue;
    }
    const svcWild = g.actions.filter((a) => /^[a-z0-9-]+:\*$/i.test(a));
    for (const a of svcWild) {
      const svc = a.split(":")[0]!.toLowerCase();
      add(g, "service_wildcard", CRITICAL_SERVICES.has(svc) ? 0.9 : SENSITIVE_SERVICES.has(svc) ? 0.65 : 0.45, `${a} on ${resStar ? "*" : g.resources.slice(0, 2).join(", ")}`, [a]);
    }
    const partial = g.actions.filter((a) => a.includes("*") && !svcWild.includes(a));
    if (partial.length) {
      const write = partial.some((a) => !READ_VERB.test(a.split(":")[1] ?? ""));
      add(g, "partial_wildcard", write ? 0.35 : 0.2, `partial wildcards ${partial.slice(0, 4).join(", ")}`, partial);
    }
    if (g.notResources) add(g, "not_resource", 0.5, `Allow + NotResource (everything except ${g.resources.slice(0, 2).join(", ")})`, g.actions);
    else if (resStar && svcWild.length === 0) {
      const nonRead = g.actions.filter((a) => !READ_VERB.test(a.split(":")[1] ?? ""));
      add(g, "resource_wildcard", nonRead.length ? 0.35 : 0.1, `Resource "*" for ${nonRead.length ? `write actions ${nonRead.slice(0, 4).join(", ")}` : "read-only actions"}`, nonRead.length ? nonRead : g.actions);
    }
  }
  if (!fullAdmin) {
    const paths = escalationPaths(grants);
    if (paths.length) {
      const allSpecific = paths.every((pid) => ESCALATION_PATHS.find((p) => p.id === pid)!.all.every((a) => grants.filter((g) => grantAllows(g, a)).every((g) => !g.resources.includes("*") && !g.notResources)));
      const conditioned = grants.filter((g) => paths.some((pid) => ESCALATION_PATHS.find((p) => p.id === pid)!.all.some((a) => grantAllows(g, a)))).every((g) => g.conditioned);
      const w = 0.9 * (allSpecific ? 0.5 : 1) * (conditioned ? 0.6 : 1);
      out.push({ type: "privilege_escalation", severity: sevOf(w), weight: Math.round(w * 100) / 100, detail: `privilege escalation: ${paths.slice(0, 5).join(" | ")}${allSpecific ? " (resource-scoped)" : ""}`, sid: null, stmt: -1, actions: paths, conditioned });
    }
  }
  return out;
}

/**
 * Services reachable through the flagged statements. A privilege-escalation
 * finding (stmt −1) is treated as admin-equivalent → every service in the universe.
 */
export function reachableServices(grants: Grant[], flagged: StatementFinding[], universe: string[]): Map<string, { write: boolean; specificArns: number | null }> {
  const out = new Map<string, { write: boolean; specificArns: number | null }>();
  const put = (svc: string, write: boolean, arns: number | null) => {
    const prev = out.get(svc);
    out.set(svc, { write: (prev?.write ?? false) || write, specificArns: prev ? (prev.specificArns === null || arns === null ? null : prev.specificArns + arns) : arns });
  };
  if (flagged.some((f) => f.stmt === -1)) {
    for (const s of universe) put(s, true, null);
    return out;
  }
  const idx = new Set(flagged.map((f) => f.stmt));
  for (const g of grants) {
    if (!idx.has(g.idx)) continue;
    const arns = g.notResources || g.resources.some((r) => r.includes("*")) ? null : g.resources.length;
    if (g.notActions || g.actions.includes("*")) {
      for (const s of universe) put(s, true, arns);
      continue;
    }
    for (const a of g.actions) {
      const [svc, op = ""] = a.toLowerCase().split(":");
      if (svc) put(svc, op === "*" || !READ_VERB.test(a.split(":")[1] ?? ""), arns);
    }
  }
  return out;
}

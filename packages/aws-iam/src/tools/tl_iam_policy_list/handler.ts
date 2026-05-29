import type { ToolContext } from "@hugr/kernel/tool";
import type { IAMProvider } from "../../adapter/client.js";
import type { IamPolicyListParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import { ListPoliciesCommand, type Policy } from "@aws-sdk/client-iam";

function resolveMaxPages(env?: Record<string, unknown>): number {
  const raw = env?.["HUGR_MAX_PAGES"];
  if (typeof raw === "string") {
    const n = Number(raw);
    if (Number.isFinite(n) && n >= 1 && n <= 200) return Math.floor(n);
  }
  return 10;
}

export const iamPolicyListHandler = async (
  rawParams: IamPolicyListParams,
  ctx: ToolContext<IAMProvider>,
) => {
  const params = rawParams;

  const policies: Policy[] = [];
  let marker: string | undefined = params.cursor;
  const MAX_PAGES = resolveMaxPages(ctx.env);
  let truncated = false;
  for (let page = 0; page < MAX_PAGES; page++) {
    const response = await ctx.provider.iam.send(new ListPoliciesCommand({
      MaxItems: 100,
      Marker: marker,
      Scope: params.scope ?? "Local",
      OnlyAttached: params.only_attached ?? false,
    }));
    policies.push(...(response.Policies ?? []));
    marker = response.Marker;
    if (!marker) break;
  }
  if (marker) truncated = true;

  if (policies.length === 0) {
    throw noDataError("IAM policies", `scope=${params.scope ?? "Local"}`);
  }

  const sections: string[] = [];
  sections.push(`## IAM Policies (${policies.length}, scope: ${params.scope ?? "Local"})`);
  sections.push("");

  // Attachment stats
  const attached = policies.filter(p => (p.AttachmentCount ?? 0) > 0).length;
  const unattached = policies.length - attached;
  sections.push(`Attached: ${attached}, Unattached: ${unattached}`);
  sections.push("");

  const maxResults = getMaxResults("concise");
  const shown = policies.slice(0, maxResults);

  const headers = ["PolicyName", "ARN", "Attachments", "Versions", "Created"];
  const rows = shown.map(p => ({
    PolicyName: sanitizeForOutput(p.PolicyName ?? ""),
    ARN: sanitizeForOutput(p.Arn ?? ""),
    Attachments: `${p.AttachmentCount ?? 0}`,
    Versions: `${p.DefaultVersionId ?? "v1"}`,
    Created: p.CreateDate?.toISOString().slice(0, 10) ?? "N/A",
  }));

  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("concise");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, policies.length, shown.length, 0);

  const baseHints: string[] = [
    "Use tl_policy_overprivilege_scan to detect wildcard (*) policies",
    "Unattached policies may be stale — consider cleanup",
    "Use scope=AWS to see AWS-managed policies, scope=All for both",
  ];
  const hints = truncated
    ? [...baseHints, `Output truncated — ${policies.length} policies processed. Pass cursor="${marker}" to continue from this point.`]
    : baseHints;

  const finalPagination = truncated ? { ...pagination, hasMore: true, nextCursor: marker } : pagination;
  return { content: trimmed, hints, pagination: finalPagination };
};

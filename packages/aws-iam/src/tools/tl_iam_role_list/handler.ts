import type { ToolContext } from "@hugr/kernel/tool";
import type { IAMProvider } from "../../adapter/client.js";
import type { IamRoleListParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import { ListRolesCommand, type Role } from "@aws-sdk/client-iam";

function resolveMaxPages(env?: Record<string, unknown>): number {
  const raw = env?.["HUGR_MAX_PAGES"];
  if (typeof raw === "string") {
    const n = Number(raw);
    if (Number.isFinite(n) && n >= 1 && n <= 200) return Math.floor(n);
  }
  return 10;
}

export const iamRoleListHandler = async (
  rawParams: IamRoleListParams,
  ctx: ToolContext<IAMProvider>,
) => {
  const params = rawParams;

  // Paginate ListRoles with hard cap of 10 pages
  const allRoles: Role[] = [];
  let marker: string | undefined = params.cursor;
  const MAX_PAGES = resolveMaxPages(ctx.env);
  for (let page = 0; page < MAX_PAGES; page++) {
    const command: ConstructorParameters<typeof ListRolesCommand>[0] = { MaxItems: 100, Marker: marker };
    if (params.path_prefix) {
      command.PathPrefix = params.path_prefix;
    }
    const response = await ctx.provider.iam.send(new ListRolesCommand(command));
    allRoles.push(...(response.Roles ?? []));
    marker = response.Marker;
    if (!marker) break;
  }
  const truncatedByPageCap = !!marker;
  const roles = allRoles;

  if (roles.length === 0) {
    throw noDataError("IAM roles", "this account");
  }

  // Categorize roles by trust principal type
  const servicePrincipalCount: Record<string, number> = {};
  for (const role of roles) {
    try {
      const trustPolicy = JSON.parse(decodeURIComponent(role.AssumeRolePolicyDocument ?? "{}"));
      const statements = trustPolicy.Statement ?? [];
      for (const stmt of statements) {
        const principal = stmt.Principal?.Service;
        if (typeof principal === "string") {
          servicePrincipalCount[principal] = (servicePrincipalCount[principal] ?? 0) + 1;
        } else if (Array.isArray(principal)) {
          for (const p of principal) {
            servicePrincipalCount[p] = (servicePrincipalCount[p] ?? 0) + 1;
          }
        }
      }
    } catch {
      // Trust policy parsing failed — skip categorization for this role
    }
  }

  const sections: string[] = [];
  sections.push(`## IAM Roles (${roles.length})`);
  sections.push("");

  if (Object.keys(servicePrincipalCount).length > 0) {
    sections.push("Trust Principal Distribution:");
    const sorted = Object.entries(servicePrincipalCount).sort((a, b) => b[1] - a[1]);
    for (const [svc, count] of sorted.slice(0, 10)) {
      sections.push(`  ${svc}: ${count}`);
    }
    sections.push("");
  }

  const maxResults = getMaxResults("concise");
  const shown = roles.slice(0, maxResults);

  const headers = ["RoleName", "RoleId", "Path", "Created", "MaxSessionHrs"];
  const rows = shown.map(r => ({
    RoleName: sanitizeForOutput(r.RoleName ?? ""),
    RoleId: sanitizeForOutput(r.RoleId ?? ""),
    Path: sanitizeForOutput(r.Path ?? "/"),
    Created: r.CreateDate?.toISOString().slice(0, 10) ?? "N/A",
    MaxSessionHrs: `${((r.MaxSessionDuration ?? 3600) / 3600).toFixed(1)}`,
  }));

  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("concise");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, roles.length, shown.length, 0);

  const hints: string[] = [
    "Use tl_iam_role_detail for in-depth info on a specific role",
    "Use tl_role_permission_blast_radius to analyze a role's effective permissions",
    "Use tl_service_role_inventory for a full service role breakdown",
    ...(truncatedByPageCap ? [`Result truncated — ${roles.length} roles processed. Pass cursor="${marker}" to continue from this point.`] : []),
  ];

  const finalPagination = truncatedByPageCap ? { ...pagination, hasMore: true, nextCursor: marker } : pagination;
  return { content: trimmed, hints, pagination: finalPagination };
};

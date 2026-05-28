import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { AwsCostProvider } from "../../adapter/client.js";
import type { OUHierarchyMapParams } from "./schema.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import { noDataError } from "../../formatter/errors.js";
import { ListRootsCommand, ListOrganizationalUnitsForParentCommand, ListChildrenCommand } from "@aws-sdk/client-organizations";

export const ouHierarchyMapHandler = async (
  rawParams: OUHierarchyMapParams,
  ctx: ToolContext<AwsCostProvider>,
): Promise<ToolResult> => {
  const params = rawParams;
  let parentId = params.parent_id;

  if (!parentId) {
    const rootsResp = await ctx.provider.organizations.send(new ListRootsCommand({}));
    const roots = rootsResp.Roots ?? [];
    if (roots.length === 0) {
      throw noDataError("organization roots", "this account");
    }
    parentId = roots[0]!.Id!;
  }

  const ousResp = await ctx.provider.organizations.send(new ListOrganizationalUnitsForParentCommand({ ParentId: parentId }));
  const ous = ousResp.OrganizationalUnits ?? [];

  const childrenResp = await ctx.provider.organizations.send(new ListChildrenCommand({ ParentId: parentId, ChildType: "ACCOUNT" }));
  const children = childrenResp.Children ?? [];

  const sections: string[] = [];
  sections.push("## OU Hierarchy Map");
  sections.push(`Parent: ${sanitizeForOutput(parentId)}`);
  sections.push(`Organizational Units: ${ous.length}`);
  sections.push(`Direct Accounts: ${children.length}`);
  sections.push("");

  if (ous.length > 0) {
    sections.push("### Organizational Units");
    const headers = ["OUId", "Name"];
    const rows = ous.map(ou => ({
      OUId: sanitizeForOutput(ou.Id ?? ""),
      Name: sanitizeForOutput(ou.Name ?? ""),
    }));
    sections.push(formatCSV(headers, rows));
    sections.push("");
  }

  if (children.length > 0) {
    sections.push("### Direct Account Children");
    const headers = ["AccountId", "Type"];
    const rows = children.map(c => ({
      AccountId: sanitizeForOutput(c.Id ?? ""),
      Type: sanitizeForOutput(c.Type ?? ""),
    }));
    sections.push(formatCSV(headers, rows));
  }

  if (ous.length === 0 && children.length === 0) {
    sections.push("No organizational units or accounts found under this parent.");
  }

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const total = ous.length + children.length;
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, total, total, 0);

  return {
    content: trimmed,
    hints: [
      "Use tl_account_structure_overview for a flat list of all accounts",
      "Use tl_scp_policy_audit to review policies attached to each OU",
    ],
    pagination,
  };
};

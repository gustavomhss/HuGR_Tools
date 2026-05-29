import type { ToolModule } from "@hugr/kernel/tool";
import type { IAMProvider } from "./adapter/client.js";

import { tool as t_access_key_rotation_check } from "./tools/tl_access_key_rotation_check/index.js";
import { tool as t_iam_account_summary } from "./tools/tl_iam_account_summary/index.js";
import { tool as t_iam_group_list } from "./tools/tl_iam_group_list/index.js";
import { tool as t_iam_policy_list } from "./tools/tl_iam_policy_list/index.js";
import { tool as t_iam_role_detail } from "./tools/tl_iam_role_detail/index.js";
import { tool as t_iam_role_list } from "./tools/tl_iam_role_list/index.js";
import { tool as t_iam_user_detail } from "./tools/tl_iam_user_detail/index.js";
import { tool as t_iam_user_list } from "./tools/tl_iam_user_list/index.js";
import { tool as t_iam_user_risk_audit } from "./tools/tl_iam_user_risk_audit/index.js";
import { tool as t_policy_overprivilege_scan } from "./tools/tl_policy_overprivilege_scan/index.js";
import { tool as t_role_permission_blast_radius } from "./tools/tl_role_permission_blast_radius/index.js";

export const tools: ToolModule<unknown, IAMProvider>[] = [
  t_access_key_rotation_check,
  t_iam_account_summary,
  t_iam_group_list,
  t_iam_policy_list,
  t_iam_role_detail,
  t_iam_role_list,
  t_iam_user_detail,
  t_iam_user_list,
  t_iam_user_risk_audit,
  t_policy_overprivilege_scan,
  t_role_permission_blast_radius,
];

export const toolByName: Record<string, ToolModule<unknown, IAMProvider>> = Object.fromEntries(
  tools.map((t) => [t.name, t])
);

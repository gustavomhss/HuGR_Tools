import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DynamoDBProvider } from "../../adapter/client.js";
import type { BackupComplianceCheckParams } from "./schema.js";
import { noDataError } from "../../formatter/errors.js";
import { sanitizeForOutput } from "../../formatter/sanitize.js";
import { formatCSV, enforceTokenBudget, getTokenBudget } from "../../formatter/output.js";
import {
  ListTablesCommand,
  DescribeContinuousBackupsCommand,
  ListBackupsCommand,
} from "@aws-sdk/client-dynamodb";

export const backupComplianceCheckHandler = async (
  rawParams: BackupComplianceCheckParams,
  ctx: ToolContext<DynamoDBProvider>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as BackupComplianceCheckParams;

  let tableNames: string[];
  if (params.table_name) {
    tableNames = [params.table_name];
  } else {
    const listResp = await ctx.provider.dynamodb.send(new ListTablesCommand({ Limit: 100 }));
    tableNames = listResp.TableNames ?? [];
  }

  if (tableNames.length === 0) {
    throw noDataError("tables", "DynamoDB account");
  }

  const results = await Promise.allSettled(
    tableNames.map(async (name) => {
      const [backup, backupList] = await Promise.all([
        ctx.provider.dynamodb.send(new DescribeContinuousBackupsCommand({ TableName: name })),
        ctx.provider.dynamodb.send(new ListBackupsCommand({ TableName: name, Limit: 5 })),
      ]);
      return { name, backup: backup.ContinuousBackupsDescription, backups: backupList.BackupSummaries ?? [] };
    }),
  );

  const headers = ["Table", "PITR", "Backups", "LastBackup", "Compliant"];
  const rows: Record<string, string>[] = [];
  let nonCompliant = 0;

  for (const r of results) {
    if (r.status === "fulfilled") {
      const { name, backup, backups } = r.value;
      const pitr = backup?.PointInTimeRecoveryDescription?.PointInTimeRecoveryStatus === "ENABLED";
      const lastBackup = backups.length > 0
        ? sanitizeForOutput(backups[0]?.BackupCreationDateTime?.toISOString() ?? "N/A")
        : "none";
      const compliant = pitr;
      if (!compliant) nonCompliant++;
      rows.push({
        Table: sanitizeForOutput(name),
        PITR: pitr ? "ENABLED" : "DISABLED",
        Backups: String(backups.length),
        LastBackup: lastBackup,
        Compliant: compliant ? "YES" : "NO",
      });
    }
  }

  const sections: string[] = [];
  sections.push(`## Backup Compliance Check (${rows.length} tables)`);
  sections.push(`Compliant: ${rows.length - nonCompliant}/${rows.length} | Non-compliant: ${nonCompliant}`);
  sections.push("");
  sections.push(formatCSV(headers, rows));

  const content = sections.join("\n");
  const budget = getTokenBudget("detailed");
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, rows.length, rows.length, 0);

  const hints: string[] = [
    "Use tl_table_health_snapshot for full table health details",
    ...(nonCompliant > 0 ? [`CRITICAL: ${nonCompliant} tables lack PITR — enable PointInTimeRecovery for compliance`] : []),
  ];

  return { content: trimmed, hints, pagination };
};

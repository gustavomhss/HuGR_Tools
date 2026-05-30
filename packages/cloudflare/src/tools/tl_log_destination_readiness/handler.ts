import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import { LogDestinationReadinessInput } from "./schema.js";
import type {
  LogDestinationReadinessParams,
  RawJob,
  AccountInfo,
  ReadinessReport,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/cloudflare-output.js";
import type { CloudflareClient, CloudflareResponse } from "../../adapter/client";

// ─── Internal types ───────────────────────────────────────────────

interface FieldEntry {
  name: string;
  type: string;
  description: string;
}

interface DatasetFieldRow {
  field_name: string;
  type: string;
  description: string;
}

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchDatasetFields(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
  datasetId: string,
): Promise<CloudflareResponse<Record<string, FieldEntry>>> {
  return ctx.provider.get<Record<string, FieldEntry>>(
    `/accounts/${accountId}/logpush/datasets/${datasetId}/fields`,
    {},
  );
}

async function fetchLogpushJobs(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<CloudflareResponse<Array<{
  id: number;
  name: string;
  dataset: string;
  destination_conf: string;
  enabled: boolean;
  error_message: string | null;
  last_complete: string | null;
  frequency: string;
}>>> {
  return ctx.provider.get(
    `/accounts/${accountId}/logpush/jobs`,
    {},
  );
}

async function fetchAccount(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<CloudflareResponse<{ id: string; name: string; type: string }>> {
  return ctx.provider.get<{ id: string; name: string; type: string }>(
    `/accounts/${accountId}`,
    {},
  );
}

// ─── Transform helpers ────────────────────────────────────────────

function buildFieldRows(
  result: Record<string, FieldEntry> | null | undefined,
): DatasetFieldRow[] {
  if (!result) return [];
  return Object.entries(result)
    .map(([key, val]) => ({
      field_name: key,
      type: val.type,
      description: val.description || "",
    }))
    .sort((a, b) => a.field_name.localeCompare(b.field_name));
}

function buildRawJobs(result: Array<{
  id: number;
  name: string;
  dataset: string;
  destination_conf: string;
  enabled: boolean;
  error_message: string | null;
  last_complete: string | null;
  frequency: string;
}> | null): RawJob[] {
  if (!result) return [];
  return result.map((job) => ({
    id: job.id,
    name: job.name || "",
    dataset: job.dataset || "",
    destination_conf: job.destination_conf || "",
    enabled: job.enabled,
    error_message: job.error_message || null,
    last_complete: job.last_complete || null,
    frequency: job.frequency || "",
  }));
}

function deriveAccountInfo(
  resp: CloudflareResponse<{ id: string; name: string; type: string }> | null,
  fallback_id: string,
): AccountInfo {
  const r = resp?.result;
  if (!r) return { id: fallback_id, name: "unknown", type: "unknown" };
  return { id: r.id, name: r.name, type: r.type };
}

function computeReadiness(
  dataset_fields: DatasetFieldRow[],
  dataset_jobs: RawJob[],
  destination_conflicts: RawJob[],
  account_info: AccountInfo,
  dataset_id: string,
): ReadinessReport {
  const existing_job_count = dataset_jobs.length;
  const conflict_count = destination_conflicts.length;
  const field_count = dataset_fields.length;
  const go_no_go = existing_job_count > 0 || conflict_count > 0 ? "REVIEW" : "GO";
  const recommendation =
    go_no_go === "GO"
      ? `No conflicts detected — safe to create new logpush job for dataset '${dataset_id}'`
      : `Review ${existing_job_count} existing dataset job(s) and ${conflict_count} destination conflict(s) before creating new job`;
  return {
    go_no_go,
    recommendation,
    existing_job_count,
    conflict_count,
    field_count,
    account_name: account_info.name,
    account_type: account_info.type,
  };
}

function formatOutput(
  params: LogDestinationReadinessParams,
  dataset_fields: DatasetFieldRow[],
  job_rows: Record<string, string>[],
  report: ReadinessReport,
): string {
  const maxFields = getMaxResults("concise");
  const shownFields = dataset_fields.slice(0, maxFields);
  const fieldRows: Record<string, string>[] = shownFields.map((f) => ({
    "Field Name": f.field_name,
    "Type": f.type,
    "Description": f.description,
  }));
  const fieldCsv = formatCSV(
    ["Field Name", "Type", "Description"],
    fieldRows,
  );

  const maxJobs = getMaxResults("concise");
  const shownJobs = job_rows.slice(0, maxJobs);
  const jobCsv = formatCSV(
    ["Job ID", "Name", "Dataset", "Destination", "Enabled", "Last Complete"],
    shownJobs,
  );

  const conflictKV = [
    `Go/No-Go: ${report.go_no_go}`,
    `Existing jobs for dataset: ${report.existing_job_count}`,
    `Destination conflicts: ${report.conflict_count}`,
    `Dataset fields available: ${report.field_count}`,
    `Account: ${report.account_name} (${report.account_type})`,
  ].join("\n");

  const decisionList = [
    `\u2022 Decision: ${report.go_no_go}`,
    `\u2022 ${report.recommendation}`,
  ].join("\n");

  const contextLine =
    `Log destination readiness for dataset '${params.dataset_id}' on account ` +
    `${params.account_id}: ${report.existing_job_count} existing job(s), ` +
    `${report.field_count} dataset fields available`;

  return [
    contextLine,
    "",
    "## Dataset Field Schema",
    shownFields.length > 0 ? fieldCsv : "(no fields available)",
    "",
    "## Existing Logpush Jobs",
    shownJobs.length > 0 ? jobCsv : "(no existing jobs)",
    "",
    "## Conflict Analysis",
    conflictKV,
    "",
    "## Readiness Decision",
    decisionList,
  ].join("\n");
}

// ─── Handler ──────────────────────────────────────────────────────

export const logDestinationReadinessHandler = async (
  rawParams: LogDestinationReadinessParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {
  void LogDestinationReadinessInput;
  const params = rawParams as unknown as LogDestinationReadinessParams;

  // Step 1: Fetch data in parallel
  const [r1, r2, r3] = await Promise.allSettled([
    fetchDatasetFields(ctx, params.account_id, params.dataset_id),
    fetchLogpushJobs(ctx, params.account_id),
    fetchAccount(ctx, params.account_id),
  ]);

  // c1 is CRITICAL — re-throw on failure
  if (r1.status === "rejected") {
    throw r1.reason;
  }

  const degraded: string[] = [];
  const jobsResp = r2.status === "fulfilled" ? r2.value : null;
  if (r2.status === "rejected") degraded.push("LogpushJobs");

  const accountResp = r3.status === "fulfilled" ? r3.value : null;
  if (r3.status === "rejected") degraded.push("Account");

  // Step 2: Transform
  const dataset_fields = buildFieldRows(r1.value.result);
  const all_jobs = buildRawJobs(jobsResp?.result ?? null);

  const dataset_jobs = all_jobs.filter(
    (j) => j.dataset.toLowerCase() === params.dataset_id.toLowerCase(),
  );

  const destination_conflicts = params.destination_type
    ? all_jobs.filter((j) =>
        j.destination_conf
          .toLowerCase()
          .startsWith(params.destination_type!.toLowerCase() + "://"),
      )
    : [];

  const account_info = deriveAccountInfo(accountResp, params.account_id);
  const report = computeReadiness(
    dataset_fields,
    dataset_jobs,
    destination_conflicts,
    account_info,
    params.dataset_id,
  );

  // Step 3: Format output
  const budget = getTokenBudget("concise", ctx.env);

  const job_rows: Record<string, string>[] = all_jobs.map((j) => ({
    "Job ID": String(j.id),
    "Name": j.name,
    "Dataset": j.dataset,
    "Destination": j.destination_conf,
    "Enabled": String(j.enabled),
    "Last Complete": j.last_complete ?? "\u2014",
  }));

  const rawContent = formatOutput(params, dataset_fields, job_rows, report);

  const total = Math.max(dataset_fields.length, all_jobs.length, 1);
  const shown = Math.max(
    Math.min(dataset_fields.length, getMaxResults("concise")),
    Math.min(all_jobs.length, getMaxResults("concise")),
    1,
  );
  const { content, pagination } = enforceTokenBudget(rawContent, budget, total, shown, 0);

  // Step 4: Hints
  const hints: string[] = [
    "Logpush jobs are scoped to account or zone level; this tool checks account-level jobs only.",
    "Dataset field schemas list all available fields; not all fields need to be included in the logpush job \u2014 specify only the fields you need via logpull_options.",
    "A 'REVIEW' decision does not block job creation \u2014 it flags conflicts that must be manually assessed before proceeding.",
  ];

  if (report.existing_job_count > 0) {
    hints.push(
      `${report.existing_job_count} existing job(s) already target dataset '${params.dataset_id}' \u2014 review for duplication before creating a new job`,
    );
  }
  if (report.conflict_count > 0) {
    hints.push(
      `${report.conflict_count} existing job(s) use the same destination type \u2014 verify the destination URL to avoid sending duplicate log data`,
    );
  }
  if (report.existing_job_count === 0 && report.conflict_count === 0) {
    hints.push(
      `No existing jobs found for dataset '${params.dataset_id}' and no destination conflicts detected \u2014 clear to proceed with new job creation`,
    );
  }
  if (report.field_count === 0) {
    hints.push(
      `No fields returned for dataset '${params.dataset_id}' \u2014 verify the dataset name is correct and the account has access to this dataset`,
    );
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  return { content, hints, pagination };
};

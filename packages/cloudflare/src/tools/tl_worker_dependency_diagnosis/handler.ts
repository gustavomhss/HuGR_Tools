import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import { WorkerDependencyDiagnosisInput } from "./schema.js";
import type {
  WorkerDependencyDiagnosisParams,
  WorkerBinding,
  BindingMapResult,
  DeploymentEntry,
  BindingHealthRow,
  RollbackTarget,
  DiagnosisResult,
  WorkerSettingsResponse,
  WorkerDeploymentsResponse,
  D1DatabaseResponse,
  KvNamespaceResponse,
  RawDeployment,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/cloudflare-output.js";
import { noDataError } from "../../adapter/cloudflare-errors.js";
import type { CloudflareClient, CloudflareResponse } from "../../adapter/client";

// Silence unused-import lint for schema (used by registration layer)
void WorkerDependencyDiagnosisInput;

// ─── Timeframe helper ────────────────────────────────────────────

function parseTimeframe(tf: string): number {
  switch (tf) {
    case "6h": return 21600000;
    case "24h": return 86400000;
    default: return 3600000;
  }
}

function getAccountId(ctx: ToolContext<CloudflareClient>): string {
  return (ctx as unknown as { accountId?: string }).accountId ?? "auto";
}

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchWorkerSettings(
  ctx: ToolContext<CloudflareClient>,
  scriptName: string,
): Promise<CloudflareResponse<WorkerSettingsResponse["result"]>> {
  const accountId = getAccountId(ctx);
  return ctx.provider.get<WorkerSettingsResponse["result"]>(
    `/accounts/${accountId}/workers/scripts/${scriptName}/settings`,
  );
}

async function fetchWorkerDeployments(
  ctx: ToolContext<CloudflareClient>,
  scriptName: string,
): Promise<CloudflareResponse<WorkerDeploymentsResponse["result"]>> {
  const accountId = getAccountId(ctx);
  return ctx.provider.get<WorkerDeploymentsResponse["result"]>(
    `/accounts/${accountId}/workers/scripts/${scriptName}/deployments`,
  );
}

async function fetchD1Database(
  ctx: ToolContext<CloudflareClient>,
  databaseId: string,
): Promise<CloudflareResponse<D1DatabaseResponse["result"]>> {
  const accountId = getAccountId(ctx);
  return ctx.provider.get<D1DatabaseResponse["result"]>(
    `/accounts/${accountId}/d1/database/${databaseId}`,
  );
}

async function fetchKvNamespace(
  ctx: ToolContext<CloudflareClient>,
  namespaceId: string,
): Promise<CloudflareResponse<KvNamespaceResponse["result"]>> {
  const accountId = getAccountId(ctx);
  return ctx.provider.get<KvNamespaceResponse["result"]>(
    `/accounts/${accountId}/storage/kv/namespaces/${namespaceId}`,
  );
}

// ─── Transformation helpers ──────────────────────────────────────

function extractBindingMap(bindings: WorkerBinding[]): BindingMapResult {
  const d1Bindings = bindings
    .filter((b) => b.type === "d1")
    .map((b) => ({ binding_name: b.name, id: b.id ?? "", type: "d1" as const }));
  const kvBindings = bindings
    .filter((b) => b.type === "kv_namespace")
    .map((b) => ({ binding_name: b.name, namespace_id: b.namespace_id ?? "", type: "kv_namespace" as const }));
  return {
    d1Bindings,
    kvBindings,
    d1BindingMissing: d1Bindings.length === 0,
    kvBindingMissing: kvBindings.length === 0,
  };
}

function sortDeployments(rawDeployments: RawDeployment[]): DeploymentEntry[] {
  return [...rawDeployments]
    .sort((a, b) => b.metadata.created_on.localeCompare(a.metadata.created_on))
    .slice(0, 5)
    .map((d) => ({
      deployment_id: d.id,
      deployment_number: d.number,
      created_on: d.metadata.created_on,
      author_email: d.metadata.author_email ?? "unknown",
      source: d.metadata.source ?? "unknown",
      triggered_by: d.annotations?.["workers/triggered_by"] ?? "manual",
      version_id: d.versions[0]?.version_id ?? "unknown",
      rollback_from: d.annotations?.["workers/rollback_from"] ?? null,
    }));
}

function buildBindingHealth(
  bindingMap: BindingMapResult,
  d1Response: CloudflareResponse<D1DatabaseResponse["result"]> | null,
  kvResponse: CloudflareResponse<KvNamespaceResponse["result"]> | null,
): BindingHealthRow[] {
  const rows: BindingHealthRow[] = [];
  for (const entry of bindingMap.d1Bindings) {
    if (d1Response?.result) {
      rows.push({
        binding_name: entry.binding_name,
        type: "d1",
        id_or_namespace_id: entry.id,
        status: "accessible",
        detail: `${d1Response.result.name} (${d1Response.result.num_tables} tables, ${d1Response.result.file_size} bytes)`,
      });
    } else {
      rows.push({
        binding_name: entry.binding_name,
        type: "d1",
        id_or_namespace_id: entry.id,
        status: "unreachable",
        detail: `GET /d1/database/${entry.id} failed`,
      });
    }
  }
  for (const entry of bindingMap.kvBindings) {
    if (kvResponse?.result) {
      rows.push({
        binding_name: entry.binding_name,
        type: "kv_namespace",
        id_or_namespace_id: entry.namespace_id,
        status: "accessible",
        detail: kvResponse.result.title,
      });
    } else {
      rows.push({
        binding_name: entry.binding_name,
        type: "kv_namespace",
        id_or_namespace_id: entry.namespace_id,
        status: "unreachable",
        detail: `GET /storage/kv/namespaces/${entry.namespace_id} failed`,
      });
    }
  }
  return rows;
}

function computeDiagnosis(
  bindingHealth: BindingHealthRow[],
  latestDeployment: DeploymentEntry | null,
  rollbackTarget: RollbackTarget | null,
  timeframe: string,
): DiagnosisResult {
  if (bindingHealth.some((b) => b.status === "unreachable")) {
    return {
      root_cause: "BINDING_MISCONFIGURATION",
      confidence: "HIGH",
      recommended_action:
        "Verify binding IDs in wrangler.toml match actual resource IDs in the account, then redeploy",
      latest_deployment: latestDeployment,
      rollback_target: rollbackTarget,
    };
  }
  if (latestDeployment !== null) {
    const deployAge = Date.now() - new Date(latestDeployment.created_on).getTime();
    if (deployAge <= parseTimeframe(timeframe)) {
      return {
        root_cause: "CODE_REGRESSION",
        confidence: "MEDIUM",
        recommended_action: `Rollback to version ${rollbackTarget?.version_id ?? "N/A"} via the Cloudflare deployments API`,
        latest_deployment: latestDeployment,
        rollback_target: rollbackTarget,
      };
    }
  }
  return {
    root_cause: "INFRASTRUCTURE_DEGRADATION",
    confidence: "LOW",
    recommended_action: "Escalate to platform-sre — check D1 and KV service status pages",
    latest_deployment: latestDeployment,
    rollback_target: rollbackTarget,
  };
}

// ─── Format helpers ──────────────────────────────────────────────

function buildKvSection(title: string, pairs: Record<string, string>): string {
  const lines = Object.entries(pairs).map(([k, v]) => `${k}: ${v}`).join("\n");
  return `### ${title}\n${lines}`;
}

function buildHints(
  diagnosis: DiagnosisResult,
  latestDeployment: DeploymentEntry | null,
  rollbackTarget: RollbackTarget | null,
  bindingMap: BindingMapResult,
  recentDeployments: DeploymentEntry[],
  scriptName: string,
): string[] {
  const hints: string[] = [
    "Deployment history is ordered newest-first. Use the rollback target version_id with the Cloudflare deployments API to revert.",
    "D1 and KV health assessment reflects configuration accessibility only — runtime error logs require LogpushJob from the observability_analytics cluster.",
    "D1 bindings use field 'id'; KV namespace bindings use field 'namespace_id' — ensure correct field is referenced when cross-checking wrangler.toml.",
  ];
  if (diagnosis.root_cause === "CODE_REGRESSION" && rollbackTarget !== null) {
    hints.push(
      `Latest deployment (version ${latestDeployment?.version_id ?? "unknown"}) falls within the error timeframe. Rollback target is version ${rollbackTarget.version_id} deployed at ${rollbackTarget.created_on}.`,
    );
  }
  if (diagnosis.root_cause === "BINDING_MISCONFIGURATION") {
    hints.push(
      "One or more bindings are unreachable. Verify binding IDs in wrangler.toml match the actual D1/KV resource IDs provisioned in the account.",
    );
  }
  if (bindingMap.d1BindingMissing) {
    hints.push(
      "No D1 binding found in Worker settings. If this Worker uses D1, ensure the binding is declared in wrangler.toml and the Worker was redeployed after the binding was added.",
    );
  }
  if (bindingMap.kvBindingMissing) {
    hints.push(
      "No KV namespace binding found in Worker settings. If this Worker uses KV, ensure the binding is declared in wrangler.toml and the Worker was redeployed after the binding was added.",
    );
  }
  if (recentDeployments.length === 0) {
    hints.push(
      `No deployments found for Worker ${scriptName}. The Worker may not have been deployed yet or the script name may be incorrect.`,
    );
  }
  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

export const workerDependencyDiagnosisHandler = async (
  rawParams: WorkerDependencyDiagnosisParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as WorkerDependencyDiagnosisParams;

  // ── Step 1: Fetch c1 and c2 in parallel (both CRITICAL) ────────
  const [r1, r2] = await Promise.allSettled([
    fetchWorkerSettings(ctx, params.script_name),
    fetchWorkerDeployments(ctx, params.script_name),
  ]);

  if (r1.status === "rejected") throw noDataError("Worker settings", `script ${params.script_name}`);
  if (r2.status === "rejected") throw noDataError("Worker deployments", `script ${params.script_name}`);

  const settingsResult = r1.value.result;
  const deploymentsResult = r2.value.result;

  // ── Step 2: Transform ──────────────────────────────────────────
  // t1: Extract binding map
  const bindingMap = extractBindingMap(settingsResult.bindings ?? []);
  // t2: Sort deployments (newest-first, top 5)
  const recentDeployments = sortDeployments(deploymentsResult.deployments ?? []);

  // Conditionally fetch c3 (D1) and c4 (KV) — skipped when bindings are absent
  const d1Id = bindingMap.d1Bindings[0]?.id;
  const kvId = bindingMap.kvBindings[0]?.namespace_id;
  const [r3, r4] = await Promise.allSettled([
    d1Id ? fetchD1Database(ctx, d1Id) : Promise.resolve(null),
    kvId ? fetchKvNamespace(ctx, kvId) : Promise.resolve(null),
  ]);
  const d1Response = r3.status === "fulfilled" ? r3.value : null;
  const kvResponse = r4.status === "fulfilled" ? r4.value : null;

  // t3: Compute rollback target
  const latestDeployment = recentDeployments[0] ?? null;
  const rollbackTarget: RollbackTarget | null = recentDeployments[1]
    ? {
        version_id: recentDeployments[1].version_id,
        deployment_id: recentDeployments[1].deployment_id,
        created_on: recentDeployments[1].created_on,
      }
    : null;

  // t4: Merge binding health; t5: Compute diagnosis
  const bindingHealth = buildBindingHealth(bindingMap, d1Response, kvResponse);
  const diagnosis = computeDiagnosis(bindingHealth, latestDeployment, rollbackTarget, params.timeframe ?? "1h");

  // ── Step 3: Format output ──────────────────────────────────────
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");

  const rcSection = buildKvSection("Root Cause Assessment", {
    "Root Cause": diagnosis.root_cause,
    Confidence: diagnosis.confidence,
    "Recommended Action": diagnosis.recommended_action,
    "Latest Version": latestDeployment?.version_id ?? "N/A",
    "Deployed At": latestDeployment?.created_on ?? "N/A",
  });

  const deplHeaders = ["#", "Version ID", "Deployed At", "Author", "Source", "Triggered By"];
  const deplRows: Record<string, string>[] = recentDeployments.map((d, i) => ({
    "#": String(i + 1),
    "Version ID": d.version_id,
    "Deployed At": d.created_on,
    "Author": d.author_email,
    "Source": d.source,
    "Triggered By": d.triggered_by,
  }));
  const shownDepls = deplRows.slice(0, maxResults);
  const deplSection = `### Recent Deployment History\n${formatCSV(deplHeaders, shownDepls)}`;

  const bindHeaders = ["Binding Name", "Type", "ID / Namespace ID", "Status", "Detail"];
  const bindRows: Record<string, string>[] = bindingHealth.slice(0, maxResults).map((b) => ({
    "Binding Name": b.binding_name,
    "Type": b.type,
    "ID / Namespace ID": b.id_or_namespace_id,
    "Status": b.status,
    "Detail": b.detail,
  }));
  const bindSection = `### Binding Health Status\n${formatCSV(bindHeaders, bindRows)}`;

  const rtPairs: Record<string, string> = rollbackTarget
    ? { "Version ID": rollbackTarget.version_id, "Deployment ID": rollbackTarget.deployment_id, "Created On": rollbackTarget.created_on }
    : { "Rollback Target": "N/A — only one deployment available" };
  const rtSection = buildKvSection("Rollback Target", rtPairs);

  const contextLine = `Diagnosing Worker ${params.script_name} — ${recentDeployments.length} deployments, ${bindingHealth.length} bindings analyzed`;
  const content = [contextLine, rcSection, deplSection, bindSection, rtSection].join("\n\n");

  const total = recentDeployments.length + bindingHealth.length;
  const shown = shownDepls.length + bindRows.length;
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, total, shown, 0);

  // ── Step 4: Hints ──────────────────────────────────────────────
  const hints = buildHints(diagnosis, latestDeployment, rollbackTarget, bindingMap, recentDeployments, params.script_name);

  return { content: trimmed, hints, pagination };
};

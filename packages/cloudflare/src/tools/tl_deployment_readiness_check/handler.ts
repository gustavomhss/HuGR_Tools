import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type {
  DeploymentReadinessCheckParams,
  WorkerScript,
  WorkerSettingsResult,
  KvNamespace,
  D1Database,
  R2Bucket,
  SecretsStoreItem,
  PagesProjectInfo,
  WorkerMeta,
  WorkerBindings,
  KvBinding,
  D1Binding,
  R2Binding,
  KvInventoryItem,
  D1InventoryItem,
  R2InventoryItem,
  DeploymentSnapshot,
  EntityDiff,
  DiffResult,
  ExpectedChange,
  ValidationResult,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget } from "../../adapter/cloudflare-output.js";
import { noDataError } from "../../adapter/cloudflare-errors.js";
import type { CloudflareClient, CloudflareResponse } from "../../adapter/client";

// ─── Simple YAML-like formatter (formatYAML not available in cloudflare package) ──

function formatYAMLLike(data: Record<string, string>): string {
  return Object.entries(data).map(([k, v]) => `${k}: ${v}`).join("\n");
}

// ─── Fetch helpers ────────────────────────────────────────────────

async function fetchWorkerScripts(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<CloudflareResponse<WorkerScript[]>> {
  return ctx.provider.get<WorkerScript[]>(
    `/accounts/${accountId}/workers/scripts`,
  );
}

async function fetchWorkerSettings(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
  scriptName: string,
): Promise<CloudflareResponse<WorkerSettingsResult>> {
  return ctx.provider.get<WorkerSettingsResult>(
    `/accounts/${accountId}/workers/scripts/${scriptName}/settings`,
  );
}

async function fetchKvNamespaces(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<CloudflareResponse<KvNamespace[]>> {
  return ctx.provider.get<KvNamespace[]>(
    `/accounts/${accountId}/storage/kv/namespaces`,
  );
}

async function fetchD1Databases(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<CloudflareResponse<D1Database[]>> {
  return ctx.provider.get<D1Database[]>(
    `/accounts/${accountId}/d1/database`,
  );
}

async function fetchR2Buckets(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<CloudflareResponse<{ buckets: R2Bucket[] }>> {
  return ctx.provider.get<{ buckets: R2Bucket[] }>(
    `/accounts/${accountId}/r2/buckets`,
  );
}

async function fetchSecretsStores(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<CloudflareResponse<SecretsStoreItem[]>> {
  return ctx.provider.get<SecretsStoreItem[]>(
    `/accounts/${accountId}/secrets_store/stores`,
  );
}

async function fetchPagesProject(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
  projectName: string,
): Promise<CloudflareResponse<PagesProjectInfo>> {
  return ctx.provider.get<PagesProjectInfo>(
    `/accounts/${accountId}/pages/projects/${projectName}`,
  );
}

// ─── t1: Extract worker meta ─────────────────────────────────────

function extractWorkerMeta(
  workers: WorkerScript[],
  target: string,
): WorkerMeta | null {
  const w = workers.find((e) => e.id === target || e.script === target);
  if (!w) return null;
  return { id: w.id, script: w.script, etag: w.etag, created_on: w.created_on, modified_on: w.modified_on };
}

// ─── t2: Extract worker bindings ─────────────────────────────────

function extractWorkerBindings(settings: WorkerSettingsResult): WorkerBindings {
  const bindings = settings.bindings ?? [];
  return {
    kv: bindings
      .filter((b) => b.type === "kv_namespace")
      .map((b): KvBinding => ({ name: b.name, namespace_id: b.namespace_id ?? "" })),
    d1: bindings
      .filter((b) => b.type === "d1")
      .map((b): D1Binding => ({ name: b.name, id: b.id ?? "" })),
    r2: bindings
      .filter((b) => b.type === "r2_bucket")
      .map((b): R2Binding => ({ name: b.name, bucket_name: b.bucket_name ?? "" })),
    secrets: bindings
      .filter((b) => b.type === "secret_text")
      .map((b) => ({ name: b.name })),
    meta: {
      compatibility_date: settings.compatibility_date ?? null,
      placement_mode: settings.placement?.mode ?? "off",
      logpush: settings.logpush ?? false,
    },
  };
}

function emptyBindings(): WorkerBindings {
  return {
    kv: [], d1: [], r2: [], secrets: [],
    meta: { compatibility_date: null, placement_mode: null, logpush: null },
  };
}

// ─── t3-t5: Storage inventory builders ───────────────────────────

function buildKvInventory(namespaces: KvNamespace[], kvBindings: KvBinding[]): KvInventoryItem[] {
  const ids = new Set(kvBindings.map((b) => b.namespace_id));
  return namespaces
    .filter((ns) => ids.has(ns.id))
    .map((ns): KvInventoryItem => ({
      id: ns.id,
      title: ns.title,
      binding_name: kvBindings.find((b) => b.namespace_id === ns.id)?.name ?? "",
    }));
}

function buildD1Inventory(databases: D1Database[], d1Bindings: D1Binding[]): D1InventoryItem[] {
  const ids = new Set(d1Bindings.map((b) => b.id));
  return databases
    .filter((db) => ids.has(db.uuid))
    .map((db): D1InventoryItem => ({
      uuid: db.uuid,
      name: db.name,
      binding_name: d1Bindings.find((b) => b.id === db.uuid)?.name ?? "",
      num_tables: db.num_tables,
    }));
}

function buildR2Inventory(buckets: R2Bucket[], r2Bindings: R2Binding[]): R2InventoryItem[] {
  const names = new Set(r2Bindings.map((b) => b.bucket_name));
  return buckets
    .filter((b) => names.has(b.name))
    .map((b): R2InventoryItem => ({
      name: b.name,
      binding_name: r2Bindings.find((r) => r.bucket_name === b.name)?.name ?? "",
      creation_date: b.creation_date,
      location: b.location,
    }));
}

// ─── t6: Build snapshot ───────────────────────────────────────────

function buildSnapshot(
  params: DeploymentReadinessCheckParams,
  workerMeta: WorkerMeta | null,
  bindings: WorkerBindings,
  kv: KvInventoryItem[],
  d1: D1InventoryItem[],
  r2: R2InventoryItem[],
  secretsStores: SecretsStoreItem[],
  pagesProject: PagesProjectInfo | null,
): DeploymentSnapshot {
  return {
    captured_at: new Date().toISOString(),
    deployment_target: params.deployment_target,
    deployment_type: params.deployment_type,
    worker: workerMeta,
    bindings: { kv, d1, r2, secrets: bindings.secrets, meta: bindings.meta },
    secrets_stores: secretsStores,
    pages_project: pagesProject,
  };
}

// ─── t7: Compute diff ─────────────────────────────────────────────

function filterTimestamps(obj: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(obj)) {
    if (!key.endsWith("_at") && !key.endsWith("_on")) result[key] = val;
  }
  return result;
}

function computeEntityDiff<T extends Record<string, unknown>>(
  current: T[],
  previous: T[],
  idField: string,
): EntityDiff<T> {
  const prevById = new Map(previous.map((p) => [String(p[idField]), p]));
  const currById = new Map(current.map((c) => [String(c[idField]), c]));
  const added: T[] = [];
  const removed: T[] = [];
  const changed: T[] = [];
  const unchanged: T[] = [];
  for (const [id, curr] of currById) {
    const prev = prevById.get(id);
    if (!prev) { added.push(curr); continue; }
    const same = JSON.stringify(filterTimestamps(curr)) === JSON.stringify(filterTimestamps(prev));
    if (same) { unchanged.push(curr); } else { changed.push(curr); }
  }
  for (const [id, prev] of prevById) {
    if (!currById.has(id)) removed.push(prev);
  }
  return { added, removed, changed, unchanged };
}

function computeDiff(snapshot: DeploymentSnapshot, preSnapshot: unknown): DiffResult | null {
  if (!preSnapshot) return null;
  const pre = preSnapshot as DeploymentSnapshot;
  return {
    kv: computeEntityDiff(
      snapshot.bindings.kv as unknown as Record<string, unknown>[],
      ((pre.bindings?.kv ?? []) as unknown as Record<string, unknown>[]),
      "id",
    ) as unknown as EntityDiff<KvInventoryItem>,
    d1: computeEntityDiff(
      snapshot.bindings.d1 as unknown as Record<string, unknown>[],
      ((pre.bindings?.d1 ?? []) as unknown as Record<string, unknown>[]),
      "uuid",
    ) as unknown as EntityDiff<D1InventoryItem>,
    r2: computeEntityDiff(
      snapshot.bindings.r2 as unknown as Record<string, unknown>[],
      ((pre.bindings?.r2 ?? []) as unknown as Record<string, unknown>[]),
      "name",
    ) as unknown as EntityDiff<R2InventoryItem>,
    secrets_stores: computeEntityDiff(
      snapshot.secrets_stores as unknown as Record<string, unknown>[],
      ((pre.secrets_stores ?? []) as unknown as Record<string, unknown>[]),
      "id",
    ) as unknown as EntityDiff<SecretsStoreItem>,
    worker_meta: {
      etag_changed: snapshot.worker?.etag !== pre.worker?.etag,
      compatibility_date_changed:
        snapshot.bindings.meta.compatibility_date !== pre.bindings?.meta?.compatibility_date,
    },
  };
}

// ─── t8: Compute validation ───────────────────────────────────────

function computeValidation(
  diff: DiffResult | null,
  expectedChanges: unknown,
): ValidationResult | null {
  if (!diff || !expectedChanges) return null;
  const changes = expectedChanges as ExpectedChange[];
  if (!Array.isArray(changes) || changes.length === 0) return null;
  const verified: ExpectedChange[] = [];
  const missing: ExpectedChange[] = [];
  for (const expected of changes) {
    const entityDiff = diff[expected.entity as keyof DiffResult] as unknown as EntityDiff<Record<string, unknown>>;
    if (!entityDiff) { missing.push(expected); continue; }
    const list = entityDiff[expected.change_type] as Array<Record<string, unknown>>;
    const found = list?.some(
      (item) => item["binding_name"] === expected.name || item["name"] === expected.name,
    );
    if (found) { verified.push(expected); } else { missing.push(expected); }
  }
  const unexpected: { entity: string; name: string; change_type: string }[] = [];
  const entityTypes = ["kv", "d1", "r2", "secrets_stores"] as const;
  const changeTypes = ["added", "removed", "changed"] as const;
  for (const entity of entityTypes) {
    for (const changeType of changeTypes) {
      const items = diff[entity][changeType] as unknown as Array<Record<string, unknown>>;
      for (const item of items) {
        const name = String(item["binding_name"] ?? item["name"] ?? "");
        const isExpected = changes.some(
          (c) => c.entity === entity && c.name === name && c.change_type === changeType,
        );
        if (!isExpected) unexpected.push({ entity, name, change_type: changeType });
      }
    }
  }
  return { verified, missing, unexpected };
}

// ─── Output formatters ────────────────────────────────────────────

function formatWorkerConfig(snapshot: DeploymentSnapshot): string {
  const w = snapshot.worker;
  if (!w) return "## Worker Configuration\n(not found — cicd_configuration mode)";
  const lines = [
    `Script: ${w.script}`,
    `ETag: ${w.etag}`,
    `Compatibility Date: ${snapshot.bindings.meta.compatibility_date ?? "—"}`,
    `Placement Mode: ${snapshot.bindings.meta.placement_mode ?? "—"}`,
    `Logpush: ${snapshot.bindings.meta.logpush ?? "—"}`,
    `Created: ${w.created_on}`,
    `Modified: ${w.modified_on}`,
  ];
  return `## Worker Configuration\n${lines.join("\n")}`;
}

function formatActiveBindings(snapshot: DeploymentSnapshot): string {
  const rows: Record<string, string>[] = [];
  for (const kv of snapshot.bindings.kv) {
    rows.push({ "Binding Name": kv.binding_name, Type: "kv_namespace", "Resource ID / Name": kv.id, "Resource Title": kv.title });
  }
  for (const d1 of snapshot.bindings.d1) {
    rows.push({ "Binding Name": d1.binding_name, Type: "d1", "Resource ID / Name": d1.uuid, "Resource Title": d1.name });
  }
  for (const r2 of snapshot.bindings.r2) {
    rows.push({ "Binding Name": r2.binding_name, Type: "r2_bucket", "Resource ID / Name": r2.name, "Resource Title": r2.location });
  }
  for (const s of snapshot.bindings.secrets) {
    rows.push({ "Binding Name": s.name, Type: "secret_text", "Resource ID / Name": "(inline)", "Resource Title": "" });
  }
  if (rows.length === 0) return "## Active Bindings\n(none configured)";
  const csv = formatCSV(
    ["Binding Name", "Type", "Resource ID / Name", "Resource Title"],
    rows,
  );
  return `## Active Bindings\n${csv}`;
}

function formatSecretsStores(snapshot: DeploymentSnapshot): string {
  if (snapshot.secrets_stores.length === 0) return "## Secrets Stores\n(none)";
  const rows: Record<string, string>[] = snapshot.secrets_stores.map((s) => ({
    "Store Name": s.name,
    "Store ID": s.id,
    "Modified At": s.modified_at,
  }));
  const csv = formatCSV(
    ["Store Name", "Store ID", "Modified At"],
    rows,
  );
  return `## Secrets Stores\n${csv}`;
}

function formatPagesProject(project: PagesProjectInfo): string {
  const yaml = formatYAMLLike({
    name: project.name,
    subdomain: project.subdomain,
    production_branch: project.source?.config?.production_branch ?? "—",
    build_command: project.build_config?.build_command ?? "—",
    latest_deployment_stage: project.latest_deployment?.stage?.name ?? "—",
    latest_deployment_status: project.latest_deployment?.stage?.status ?? "—",
  });
  return `## Pages Project\n${yaml}`;
}

function formatDiff(diff: DiffResult): string {
  const rows: Record<string, string>[] = [];
  const pushRows = (entity: string, d: EntityDiff<Record<string, unknown>>, nameField: string) => {
    for (const item of d.added) rows.push({ Entity: entity, Name: String(item[nameField] ?? ""), "Change Type": "added", Before: "—", After: String(item["id"] ?? item["uuid"] ?? item["name"] ?? "") });
    for (const item of d.removed) rows.push({ Entity: entity, Name: String(item[nameField] ?? ""), "Change Type": "removed", Before: String(item["id"] ?? item["uuid"] ?? item["name"] ?? ""), After: "—" });
    for (const item of d.changed) rows.push({ Entity: entity, Name: String(item[nameField] ?? ""), "Change Type": "changed", Before: "see snapshot", After: "see snapshot" });
  };
  pushRows("kv", diff.kv as unknown as EntityDiff<Record<string, unknown>>, "binding_name");
  pushRows("d1", diff.d1 as unknown as EntityDiff<Record<string, unknown>>, "binding_name");
  pushRows("r2", diff.r2 as unknown as EntityDiff<Record<string, unknown>>, "binding_name");
  pushRows("secrets_stores", diff.secrets_stores as unknown as EntityDiff<Record<string, unknown>>, "name");
  const metaRows: Record<string, string>[] = [];
  if (diff.worker_meta.etag_changed) metaRows.push({ Entity: "worker", Name: "etag", "Change Type": "changed", Before: "previous", After: "current" });
  if (diff.worker_meta.compatibility_date_changed) metaRows.push({ Entity: "worker", Name: "compatibility_date", "Change Type": "changed", Before: "previous", After: "current" });
  const allRows = [...rows, ...metaRows];
  if (allRows.length === 0) return "## Configuration Diff\n(no changes detected)";
  const csv = formatCSV(
    ["Entity", "Name", "Change Type", "Before", "After"],
    allRows,
  );
  return `## Configuration Diff\n${csv}`;
}

function formatValidation(validation: ValidationResult): string {
  const rows: Record<string, string>[] = [
    ...validation.verified.map((c) => ({
      "Expected Change": `${c.change_type} ${c.entity}/${c.name}`,
      Entity: c.entity, Name: c.name, Status: "VERIFIED", Notes: "",
    })),
    ...validation.missing.map((c) => ({
      "Expected Change": `${c.change_type} ${c.entity}/${c.name}`,
      Entity: c.entity, Name: c.name, Status: "MISSING", Notes: "Not reflected in deployment",
    })),
    ...validation.unexpected.map((c) => ({
      "Expected Change": `${c.change_type} ${c.entity}/${c.name}`,
      Entity: c.entity, Name: c.name, Status: "UNEXPECTED", Notes: "Not in expected_changes",
    })),
  ];
  if (rows.length === 0) return "## Change Validation\n(no expected changes to validate)";
  const csv = formatCSV(
    ["Expected Change", "Entity", "Name", "Status", "Notes"],
    rows,
  );
  return `## Change Validation\n${csv}`;
}

// ─── Handler ──────────────────────────────────────────────────────

export const deploymentReadinessCheckHandler = async (
  rawParams: DeploymentReadinessCheckParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as DeploymentReadinessCheckParams;

  // Step 1: Fetch all APIs in parallel
  const [r1, r2, r3, r4, r5, r6, r7] = await Promise.allSettled([
    fetchWorkerScripts(ctx, params.account_id),
    fetchWorkerSettings(ctx, params.account_id, params.deployment_target),
    fetchKvNamespaces(ctx, params.account_id),
    fetchD1Databases(ctx, params.account_id),
    fetchR2Buckets(ctx, params.account_id),
    fetchSecretsStores(ctx, params.account_id),
    fetchPagesProject(ctx, params.account_id, params.deployment_target),
  ]);

  // Step 2: Check critical calls and collect degraded APIs
  if (r1.status === "rejected") throw noDataError("Worker", "worker scripts listing");
  if (r2.status === "rejected" && params.deployment_type !== "cicd_configuration") {
    throw noDataError("WorkerSettings", "worker settings fetch");
  }

  const degraded: string[] = [];
  if (r3.status === "rejected") degraded.push("KvNamespace");
  if (r4.status === "rejected") degraded.push("D1Database");
  if (r5.status === "rejected") degraded.push("R2Bucket");
  if (r6.status === "rejected") degraded.push("SecretsStore");

  const c1Workers = r1.value.result ?? [];
  const c2Settings = r2.status === "fulfilled" ? r2.value.result : null;
  const c3Namespaces = r3.status === "fulfilled" ? (r3.value.result ?? []) : [];
  const c4Databases = r4.status === "fulfilled" ? (r4.value.result ?? []) : [];
  const c5Buckets = r5.status === "fulfilled" ? (r5.value.result?.buckets ?? []) : [];
  const c6Stores = r6.status === "fulfilled" ? (r6.value.result ?? []) : [];
  const c7Pages = r7.status === "fulfilled" ? (r7.value?.result ?? null) : null;

  // t1: Find worker in listing
  const workerMeta = extractWorkerMeta(c1Workers, params.deployment_target);
  if (!workerMeta && params.deployment_type !== "cicd_configuration") {
    throw noDataError("Worker", "worker not found in listing");
  }

  // t2: Group bindings by type
  const workerBindings = c2Settings ? extractWorkerBindings(c2Settings) : emptyBindings();

  // t3-t5: Resolve storage resources
  const kvInventory = buildKvInventory(c3Namespaces, workerBindings.kv);
  const d1Inventory = buildD1Inventory(c4Databases, workerBindings.d1);
  const r2Inventory = buildR2Inventory(c5Buckets, workerBindings.r2);

  // t6: Build unified snapshot
  const snapshot = buildSnapshot(
    params, workerMeta, workerBindings,
    kvInventory, d1Inventory, r2Inventory,
    c6Stores, c7Pages,
  );

  // t7: Compute diff if pre_snapshot provided
  const diff = computeDiff(snapshot, params.pre_snapshot ?? null);

  // t8: Validate expected changes if provided
  const validation = computeValidation(diff, params.expected_changes ?? null);

  // Step 3: Format output
  const sections: string[] = [
    formatWorkerConfig(snapshot),
    formatActiveBindings(snapshot),
    formatSecretsStores(snapshot),
  ];
  if (snapshot.pages_project) sections.push(formatPagesProject(snapshot.pages_project));
  if (diff) sections.push(formatDiff(diff));
  if (validation) sections.push(formatValidation(validation));

  const contextLine = `Deployment readiness check for ${params.deployment_target} (${params.deployment_type}) — snapshot captured at ${snapshot.captured_at}`;
  const content = `${contextLine}\n\n${sections.join("\n\n")}`;

  const budget = getTokenBudget("concise");
  const totalItems = kvInventory.length + d1Inventory.length + r2Inventory.length + c6Stores.length;
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, totalItems, totalItems, 0);

  // Step 4: Hints
  const hints: string[] = [
    "Deployment types: binding_update (Worker bindings to KV/D1/R2/Secrets), durable_objects_setup (Durable Objects namespace config), cicd_configuration (Pages and Build triggers)",
    "Provide pre_snapshot (the JSON output from a prior run of this tool) to generate a diff report showing what changed after deployment",
    "Worker binding types: kv_namespace (KV Namespace), d1 (D1 Database), r2_bucket (R2 Bucket), secret_text (inline secret), service (service binding to another Worker)",
  ];

  if (!params.pre_snapshot) {
    hints.push(
      "No pre-deployment snapshot provided — output shows current state only. Call this tool again after deployment with pre_snapshot set to the snapshot from this run to generate a diff report.",
    );
  }
  if (diff && (diff.kv.removed.length > 0 || diff.d1.removed.length > 0 || diff.r2.removed.length > 0)) {
    hints.push("One or more storage bindings were removed — verify this is intentional before promoting to production.");
  }
  if (validation && validation.missing.length > 0) {
    hints.push(`${validation.missing.length} expected change(s) were not reflected in the deployment — verify the deployment completed successfully.`);
  }
  if (validation && validation.unexpected.length > 0) {
    hints.push(`${validation.unexpected.length} unexpected change(s) detected that were not in expected_changes: ${validation.unexpected.map((c) => `${c.entity}/${c.name}`).join(", ")}.`);
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  return { content: trimmed, hints, pagination };
};

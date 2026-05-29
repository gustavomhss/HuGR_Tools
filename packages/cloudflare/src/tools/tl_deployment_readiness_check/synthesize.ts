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

// ─── t1: Extract worker meta ─────────────────────────────────────

export function extractWorkerMeta(
  workers: WorkerScript[],
  target: string,
): WorkerMeta | null {
  const w = workers.find((e) => e.id === target || e.script === target);
  if (!w) return null;
  return { id: w.id, script: w.script, etag: w.etag, created_on: w.created_on, modified_on: w.modified_on };
}

// ─── t2: Extract worker bindings ─────────────────────────────────

export function extractWorkerBindings(settings: WorkerSettingsResult): WorkerBindings {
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

export function emptyBindings(): WorkerBindings {
  return {
    kv: [], d1: [], r2: [], secrets: [],
    meta: { compatibility_date: null, placement_mode: null, logpush: null },
  };
}

// ─── t3-t5: Storage inventory builders ───────────────────────────

export function buildKvInventory(namespaces: KvNamespace[], kvBindings: KvBinding[]): KvInventoryItem[] {
  const ids = new Set(kvBindings.map((b) => b.namespace_id));
  return namespaces
    .filter((ns) => ids.has(ns.id))
    .map((ns): KvInventoryItem => ({
      id: ns.id,
      title: ns.title,
      binding_name: kvBindings.find((b) => b.namespace_id === ns.id)?.name ?? "",
    }));
}

export function buildD1Inventory(databases: D1Database[], d1Bindings: D1Binding[]): D1InventoryItem[] {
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

export function buildR2Inventory(buckets: R2Bucket[], r2Bindings: R2Binding[]): R2InventoryItem[] {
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

export function buildSnapshot(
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

export function computeDiff(snapshot: DeploymentSnapshot, preSnapshot: unknown): DiffResult | null {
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

export function computeValidation(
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

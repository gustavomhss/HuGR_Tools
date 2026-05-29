import type {
  SecretsStoreItem,
  PagesProjectInfo,
  DeploymentSnapshot,
  EntityDiff,
  DiffResult,
  KvInventoryItem,
  D1InventoryItem,
  R2InventoryItem,
  ValidationResult,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";

// ─── Simple YAML-like formatter ───────────────────────────────────

function formatYAMLLike(data: Record<string, string>): string {
  return Object.entries(data).map(([k, v]) => `${k}: ${v}`).join("\n");
}

// ─── Output formatters ────────────────────────────────────────────

export function formatWorkerConfig(snapshot: DeploymentSnapshot): string {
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

export function formatActiveBindings(snapshot: DeploymentSnapshot): string {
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

export function formatSecretsStores(snapshot: DeploymentSnapshot): string {
  if (snapshot.secrets_stores.length === 0) return "## Secrets Stores\n(none)";
  const rows: Record<string, string>[] = snapshot.secrets_stores.map((s: SecretsStoreItem) => ({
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

export function formatPagesProject(project: PagesProjectInfo): string {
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

export function formatDiff(diff: DiffResult): string {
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

export function formatValidation(validation: ValidationResult): string {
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

// Keep type re-exports for handler
export type { KvInventoryItem, D1InventoryItem, R2InventoryItem };

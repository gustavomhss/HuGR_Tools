import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { DeploymentReadinessCheckParams } from "./types.js";
import { enforceTokenBudget, getTokenBudget } from "../../adapter/cloudflare-output.js";
import { noDataError } from "../../adapter/cloudflare-errors.js";
import type { CloudflareClient } from "../../adapter/client";
import {
  fetchWorkerScripts,
  fetchWorkerSettings,
  fetchKvNamespaces,
  fetchD1Databases,
  fetchR2Buckets,
  fetchSecretsStores,
  fetchPagesProject,
} from "./fetchers.js";
import {
  extractWorkerMeta,
  extractWorkerBindings,
  emptyBindings,
  buildKvInventory,
  buildD1Inventory,
  buildR2Inventory,
  buildSnapshot,
  computeDiff,
  computeValidation,
} from "./synthesize.js";
import {
  formatWorkerConfig,
  formatActiveBindings,
  formatSecretsStores,
  formatPagesProject,
  formatDiff,
  formatValidation,
} from "./format.js";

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

  const budget = getTokenBudget("concise", ctx.env);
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

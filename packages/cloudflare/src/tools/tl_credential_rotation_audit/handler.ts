import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import { CredentialRotationAuditInput } from "./schema.js";
import type {
  CredentialRotationAuditParams,
  BuildTokenApiItem,
  SecretsStoreApiItem,
  PagesProjectApiItem,
  BuildTokenReference,
  SecretStoreReference,
  PagesProjectReference,
  DependencyGraph,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/cloudflare-output.js";
import type { CloudflareClient, CloudflareResponse } from "../../adapter/client";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchBuildTokens(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<CloudflareResponse<BuildTokenApiItem[]>> {
  return ctx.provider.get<BuildTokenApiItem[]>(
    `/accounts/${accountId}/builds/tokens`,
  );
}

async function fetchSecretsStores(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<CloudflareResponse<SecretsStoreApiItem[]>> {
  return ctx.provider.get<SecretsStoreApiItem[]>(
    `/accounts/${accountId}/secrets_store/stores`,
  );
}

async function fetchPagesProjects(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
): Promise<CloudflareResponse<PagesProjectApiItem[]>> {
  return ctx.provider.get<PagesProjectApiItem[]>(
    `/accounts/${accountId}/pages/projects`,
  );
}

// ─── Transformation helpers ──────────────────────────────────────

function filterBuildTokens(
  tokens: BuildTokenApiItem[],
  credentialName: string,
): BuildTokenReference[] {
  const lower = credentialName.toLowerCase();
  return tokens
    .filter((t) => t.name.toLowerCase() === lower)
    .map((t) => ({
      id: t.id,
      name: t.name,
      created_at: t.created_at,
      updated_at: t.updated_at,
      reference_type: "BUILD_TOKEN",
    }));
}

function filterSecretStores(
  stores: SecretsStoreApiItem[],
  credentialName: string,
): SecretStoreReference[] {
  const lower = credentialName.toLowerCase();
  return stores
    .filter((s) => s.name.toLowerCase() === lower || s.name.toLowerCase().includes(lower))
    .map((s) => ({
      store_id: s.id,
      store_name: s.name,
      created_at: s.created_at,
      reference_type: "SECRET_STORE",
    }));
}

function filterPagesProjects(
  projects: PagesProjectApiItem[],
  credentialName: string,
): PagesProjectReference[] {
  const lower = credentialName.toLowerCase();
  return projects
    .filter((p) => {
      const configStr = JSON.stringify(p.build_config ?? {}).toLowerCase();
      return configStr.includes(lower) || p.name.toLowerCase().includes(lower);
    })
    .map((p) => ({
      project_name: p.name,
      project_id: p.id,
      build_command: p.build_config?.build_command ?? null,
      source_repo: p.source?.config?.repo_name ?? null,
      production_branch: p.source?.config?.production_branch ?? null,
      latest_deployment_status: p.latest_deployment?.stage?.status ?? "unknown",
      reference_type: "PAGES_PROJECT",
    }));
}

function buildDependencyGraph(
  credentialName: string,
  buildTokens: BuildTokenReference[],
  secretStores: SecretStoreReference[],
  pagesProjects: PagesProjectReference[],
): DependencyGraph {
  const sortedTokens = [...buildTokens].sort((a, b) => a.name.localeCompare(b.name));
  const sortedStores = [...secretStores].sort((a, b) => a.store_name.localeCompare(b.store_name));
  const sortedPages = [...pagesProjects].sort((a, b) => a.project_name.localeCompare(b.project_name));
  return {
    credential_name: credentialName,
    total_references: sortedTokens.length + sortedStores.length + sortedPages.length,
    build_token_count: sortedTokens.length,
    secret_store_count: sortedStores.length,
    pages_project_count: sortedPages.length,
    build_token_references: sortedTokens,
    secret_store_references: sortedStores,
    pages_project_references: sortedPages,
    scan_timestamp: new Date().toISOString(),
  };
}

function buildTableSections(
  graph: DependencyGraph,
  maxResults: number,
): { tokenTable: string; storeTable: string; pagesTable: string; shownCount: number } {
  const tokenRows: Record<string, string>[] = graph.build_token_references.map((r) => ({
    "Token Name": r.name,
    "Token ID": r.id,
    "Created At": r.created_at,
    "Last Updated": r.updated_at,
  }));
  const storeRows: Record<string, string>[] = graph.secret_store_references.map((r) => ({
    "Store Name": r.store_name,
    "Store ID": r.store_id,
    "Created At": r.created_at,
  }));
  const pagesRows: Record<string, string>[] = graph.pages_project_references.map((r) => ({
    "Project Name": r.project_name,
    "Source Repo": r.source_repo ?? "",
    "Production Branch": r.production_branch ?? "",
    "Latest Deployment Status": r.latest_deployment_status,
  }));

  const shownTokens = tokenRows.slice(0, maxResults);
  const shownStores = storeRows.slice(0, maxResults);
  const shownPages = pagesRows.slice(0, maxResults);

  return {
    tokenTable:
      shownTokens.length > 0
        ? formatCSV(["Token Name", "Token ID", "Created At", "Last Updated"], shownTokens)
        : "(none)",
    storeTable:
      shownStores.length > 0
        ? formatCSV(["Store Name", "Store ID", "Created At"], shownStores)
        : "(none)",
    pagesTable:
      shownPages.length > 0
        ? formatCSV(["Project Name", "Source Repo", "Production Branch", "Latest Deployment Status"], shownPages)
        : "(none)",
    shownCount: shownTokens.length + shownStores.length + shownPages.length,
  };
}

// ─── Handler ─────────────────────────────────────────────────────

export const credentialRotationAuditHandler = async (
  rawParams: CredentialRotationAuditParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as CredentialRotationAuditParams;

  // Step 1: Fetch (parallel)
  const [r1, r2, r3] = await Promise.allSettled([
    fetchBuildTokens(ctx, params.account_id),
    fetchSecretsStores(ctx, params.account_id),
    fetchPagesProjects(ctx, params.account_id),
  ]);

  if (r1.status === "rejected") throw r1.reason as Error;

  const allBuildTokens = r1.value.result ?? [];
  const allSecretsStores = r2.status === "fulfilled" ? (r2.value.result ?? []) : [];
  const allPagesProjects = r3.status === "fulfilled" ? (r3.value.result ?? []) : [];

  const degraded: string[] = [];
  if (r2.status === "rejected") degraded.push("SecretsStore");
  if (r3.status === "rejected") degraded.push("PagesProject");

  // Step 2: Transform
  const matchingTokens = filterBuildTokens(allBuildTokens, params.credential_name);
  const matchingStores = filterSecretStores(allSecretsStores, params.credential_name);
  const matchingPages =
    params.include_pages !== false
      ? filterPagesProjects(allPagesProjects, params.credential_name)
      : [];
  const graph = buildDependencyGraph(
    params.credential_name,
    matchingTokens,
    matchingStores,
    matchingPages,
  );

  // Step 3: Format output
  const maxResults = getMaxResults("concise");
  const { tokenTable, storeTable, pagesTable, shownCount } = buildTableSections(graph, maxResults);

  const summary = [
    `Credential Name: ${graph.credential_name}`,
    `Total References: ${graph.total_references}`,
    `Build Token Count: ${graph.build_token_count}`,
    `Secret Store Count: ${graph.secret_store_count}`,
    `Pages Project Count: ${graph.pages_project_count}`,
    `Scan Timestamp: ${graph.scan_timestamp}`,
  ].join("\n");

  const contextLine = `Credential '${graph.credential_name}' found in ${graph.total_references} reference(s): ${graph.build_token_count} build token(s), ${graph.secret_store_count} secret store(s), ${graph.pages_project_count} Pages project(s)`;

  const rawContent = [
    contextLine,
    "",
    "## Build Token References",
    tokenTable,
    "",
    "## Secret Store References",
    storeTable,
    "",
    "## Pages Project References",
    pagesTable,
    "",
    "## Dependency Summary",
    summary,
  ].join("\n");

  const budget = getTokenBudget("concise", ctx.env);
  const { content, pagination } = enforceTokenBudget(
    rawContent, budget, graph.total_references, shownCount, 0,
  );

  // Step 4: Hints
  const hints: string[] = [
    "Build tokens are account-scoped and shared across all CI/CD triggers within the account",
    "SecretsStore scan matches at store name level only; individual secret entries within a store cannot be scanned without per-store API calls not modeled here",
    "Pages project build_config is checked for credential name string presence; update all matching projects before rotating the credential to avoid deployment interruptions",
    "All three resource type scans (build tokens, secret stores, Pages projects) are executed in parallel",
  ];

  if (graph.total_references === 0) {
    hints.push(
      `No references found for credential '${graph.credential_name}'. Verify the credential name matches exactly — the search is case-insensitive but requires a substring match in build_config or an exact name match for tokens and stores.`,
    );
  }
  if (graph.pages_project_references.length > 0) {
    hints.push(
      `${graph.pages_project_count} Pages project(s) reference this credential in their build configuration. Update each project's build config before rotating to avoid deployment interruptions.`,
    );
  }
  if (graph.build_token_references.length > 0) {
    hints.push(
      `${graph.build_token_count} build token(s) match this credential name. Verify each token is intended for rotation before proceeding — deleting the wrong token will break all associated CI/CD triggers.`,
    );
  }
  if (graph.secret_store_references.length > 0) {
    hints.push(
      `${graph.secret_store_count} secret store(s) match this credential name. Individual secrets within these stores may also reference this credential — inspect each store manually via the dashboard.`,
    );
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  return { content, hints, pagination };
};

void CredentialRotationAuditInput;

import type { ToolContext } from "@hugr/kernel/tool";
import type { ToolResult } from "../../types/index.js";
import type { SupabaseProvider } from "../../adapter/client.js";
import { SecretInventoryInput } from "./schema.js";
import type { SecretInventoryParams, SecretEntry } from "./types.js";
import { formatCSV, enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/supabase-output.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchSecrets(
  ctx: ToolContext<SupabaseProvider>,
  params: { ref: string },
): Promise<SecretEntry[]> {
  return ctx.provider.supabase.get<SecretEntry[]>(`/v1/projects/${params.ref}/secrets`);
}

// ─── Handler ─────────────────────────────────────────────────────

export const secretInventoryHandler= async (rawParams: Record<string, unknown>, ctx: ToolContext<SupabaseProvider>): Promise<ToolResult> => {
  const params = rawParams as unknown as SecretInventoryParams;

  // ── Step 1: Fetch ──────────────────────────────────────────────
  const secrets = await fetchSecrets(ctx, params);

  // ── Step 2: Transform ──────────────────────────────────────────
  // t1: EXTRACT — response is already the array of { name: string }
  // t2: FILTER — exact case-sensitive match if secret_name is provided
  const filtered = params.secret_name
    ? secrets.filter((s) => s.name === params.secret_name)
    : secrets;

  // t3: SORT — ASC by name using locale-insensitive comparison
  const sorted = [...filtered].sort((a, b) => a.name.localeCompare(b.name));

  // ── Step 3: Format output ──────────────────────────────────────
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const total = sorted.length;
  const shown = sorted.slice(0, maxResults);

  const contextLine = `Showing ${total} secret(s) for project ${params.ref}`;

  const headers = ["Name"];
  const rows: Record<string, string>[] = shown.map((s) => ({
    "Name": s.name,
  }));

  const content = `${contextLine}\n\n${formatCSV(headers, rows)}`;

  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, total, shown.length, 0,
  );

  // ── Step 4: Hints ──────────────────────────────────────────────
  const hints: string[] = [
    "Secret values are not returned by the API — only secret names are visible in the inventory",
    "Secrets are injected as environment variables into Edge Functions at runtime",
    "Secrets are managed as bulk arrays: POST /v1/projects/{ref}/secrets to upsert key-value pairs, DELETE to remove secrets by name",
  ];

  if (total === 0 && !params.secret_name) {
    hints.push(
      `No secrets found for project ${params.ref}. The project may have no secrets configured.`,
    );
  }
  if (params.secret_name && total === 0) {
    hints.push(
      `Secret '${params.secret_name}' not found in project ${params.ref}. Verify the exact name — matching is case-sensitive.`,
    );
  }
  if (total > 50) {
    hints.push(
      `${total} secrets found. Consider auditing for stale or unused secrets before initiating rotation.`,
    );
  }

  // ── Step 5: Return ─────────────────────────────────────────────
  return { content: trimmed, hints, pagination };
};

void SecretInventoryInput;

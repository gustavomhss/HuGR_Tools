import type { ToolContext } from "@hugr/kernel/tool";
import type { ToolResult } from "../../types/index.js";
import type { SupabaseProvider } from "../../adapter/client.js";
import { ApiKeyInspectorInput } from "./schema.js";
import type { ApiKeyInspectorParams, ApiKeyItem } from "./types.js";
import {
  formatCSV,
  enforceTokenBudget,
  getTokenBudget,
  getMaxResults,
} from "../../adapter/supabase-output.js";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchApiKeys(
  ctx: ToolContext<SupabaseProvider>,
  params: { project_ref: string },
): Promise<ApiKeyItem[]> {
  return ctx.provider.supabase.get<ApiKeyItem[]>(
    `/v1/projects/${params.project_ref}/api-keys`,
    {},
  );
}

// ─── Handler ─────────────────────────────────────────────────────

export const apiKeyInspectorHandler= async (rawParams: Record<string, unknown>, ctx: ToolContext<SupabaseProvider>): Promise<ToolResult> => {
  const params = rawParams as unknown as ApiKeyInspectorParams;

  // ── Step 1: Fetch ───────────────────────────────────────────
  const response = await fetchApiKeys(ctx, params);

  // ── Step 2: Transform ───────────────────────────────────────

  // t1: EXTRACT — response is already a flat array
  const allKeys = response;

  // t2: FILTER — by key_id if provided and non-empty
  const hasKeyId = typeof params.key_id === "string" && params.key_id !== "";
  const filteredKeys = hasKeyId
    ? allKeys.filter((k) => k.id === params.key_id)
    : allKeys;

  // t3: SORT by name ASC (created_at not available from the API)
  const sortedKeys = [...filteredKeys].sort((a, b) =>
    a.name.localeCompare(b.name),
  );

  // ── Step 3: Format output ────────────────────────────────────
  const budget = getTokenBudget("concise", ctx.env);
  const maxResults = getMaxResults("concise");
  const total = sortedKeys.length;
  const shown = sortedKeys.slice(0, maxResults);

  // INV-S002: Never include full api_key in output — only show prefix, name, type, description
  const headers = ["Name", "Type", "Prefix", "Description"];
  const rows: Record<string, string>[] = shown.map((k) => ({
    "Name": k.name,
    "Type": k.type,
    "Prefix": k.prefix,
    "Description": k.description ?? "",
  }));

  const contextLine = `Showing ${total} API key(s) for project ${params.project_ref}`;
  const content = `${contextLine}\n\n${formatCSV(headers, rows)}`;

  const { content: trimmed, pagination } = enforceTokenBudget(
    content,
    budget,
    total,
    shown.length,
    0,
  );

  // ── Step 4: Hints ────────────────────────────────────────────
  const hints: string[] = [
    "API key types: 'anon' (public, safe for client-side use), 'service_role' (elevated privileges, server-side only), 'custom' (user-defined scoped keys).",
    "The 'prefix' field shows the first characters of the key — use this to identify keys in logs without exposing the full secret value.",
  ];

  if (sortedKeys.some((k) => k.type === "service_role")) {
    hints.push(
      "Service role key(s) present — these carry elevated privileges and must not be exposed in client-side code or public repositories.",
    );
  }

  if (sortedKeys.length === 0 && !hasKeyId) {
    hints.push(
      "No API keys found for this project. Verify the project_ref is correct and that the project is active.",
    );
  }

  if (hasKeyId && sortedKeys.length === 0) {
    hints.push(
      `No API key found with ID '${params.key_id}'. The key may have been deleted or the ID may be incorrect.`,
    );
  }

  // ── Step 5: Return ──────────────────────────────────────────
  return { content: trimmed, hints, pagination };
};

void ApiKeyInspectorInput;

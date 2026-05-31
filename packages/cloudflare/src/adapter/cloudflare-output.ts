// Cloudflare output formatting adapter.
// Provides the package-local calling conventions for formatCSV (explicit headers),
// getTokenBudget / getMaxResults (DetailLevel), and enforceTokenBudget
// (content + pagination state).  These conventions differ from the kernel's
// generic API, so they live here as provider-local adapters rather than as
// direct kernel re-exports.

import {
  CSV_DELIMITER,
  CHARS_PER_TOKEN,
  TOKEN_BUDGET_HARD_LIMIT,
  TOKEN_BUDGET_CONCISE,
  TOKEN_BUDGET_DETAILED,
  MAX_RESULTS_DEFAULT,
  MAX_RESULTS_DETAILED,
} from "../constants.js";
import type { DetailLevel, PaginationInfo } from "../types/index.js";

// --- CSV (RFC 4180) ---

function escapeCSVField(field: string): string {
  const s = String(field);
  if (s.includes(CSV_DELIMITER) || s.includes('"') || s.includes("\n")) {
    return '"' + s.replace(/"/g, '""') + '"';
  }
  return s;
}

export function formatCSV(
  headers: string[],
  rows: Record<string, string>[],
): string {
  const headerLine = headers.map(escapeCSVField).join(CSV_DELIMITER);
  const dataLines = rows.map((row) =>
    headers.map((h) => escapeCSVField(String(row[h] ?? ""))).join(CSV_DELIMITER),
  );
  return [headerLine, ...dataLines].join("\n");
}

// --- Token budget ---

function estimateTokens(text: string): number {
  return Math.ceil(text.length / CHARS_PER_TOKEN);
}

export function getTokenBudget(detail: DetailLevel, envObj?: Record<string, unknown>): number {
  // 1. Explicit env object — CF Workers pass wrangler [vars] via this path.
  const cfVal = envObj?.["HUGR_TOKEN_BUDGET"];
  if (typeof cfVal === "string") {
    const n = Number(cfVal);
    if (Number.isFinite(n) && n > 0) return n;
  }
  // 2. process.env fallback — Node local CLI / smoke runs.
  // Workers-target tsconfig has no `process` global; access via globalThis.
  const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  const nodeVal = proc?.env?.HUGR_TOKEN_BUDGET;
  if (nodeVal) {
    const n = Number(nodeVal);
    if (Number.isFinite(n) && n > 0) return n;
  }
  return detail === "detailed" ? TOKEN_BUDGET_DETAILED : TOKEN_BUDGET_CONCISE;
}

export function getMaxResults(detail: DetailLevel): number {
  return detail === "detailed" ? MAX_RESULTS_DETAILED : MAX_RESULTS_DEFAULT;
}

export interface EnforceBudgetResult {
  content: string;
  pagination?: PaginationInfo;
  truncated: boolean;
}

export function enforceTokenBudget(
  content: string,
  budget: number,
  totalItems: number,
  shownItems: number,
  offset: number,
): EnforceBudgetResult {
  const effectiveBudget = Math.min(budget, TOKEN_BUDGET_HARD_LIMIT);
  const tokens = estimateTokens(content);

  if (tokens <= effectiveBudget) {
    return {
      content,
      truncated: false,
      pagination:
        offset + shownItems < totalItems
          ? { offset, shownItems, totalItems, hasMore: true }
          : undefined,
    };
  }

  // Truncate: keep lines within budget, reserving space for pagination hint
  const PAGINATION_HINT_RESERVE = 120;
  const maxChars = Math.max(0, effectiveBudget * CHARS_PER_TOKEN - PAGINATION_HINT_RESERVE);
  const lines = content.split("\n");
  let result = "";
  let keptLines = 0;

  for (const line of lines) {
    const addition = keptLines > 0 ? line.length + 1 : line.length; // +1 for \n
    if (result.length + addition > maxChars) break;
    result += (keptLines > 0 ? "\n" : "") + line;
    keptLines++;
  }

  const paginationHint = `\nShowing ${shownItems} of ${totalItems}. Use offset=${offset + shownItems} for next page.`;
  result += paginationHint;

  return {
    content: result,
    truncated: true,
    pagination: {
      offset,
      shownItems,
      totalItems,
      hasMore: offset + shownItems < totalItems,
    },
  };
}

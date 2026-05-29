// Stripe output formatting adapter.
// Provides the package-local calling conventions for formatCSV (explicit headers),
// getTokenBudget / getMaxResults (DetailLevel), enforceTokenBudget
// (content + pagination state), and livemode mix detection.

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

// --- Livemode mix detection ---

/**
 * Returns true when the records array contains at least one entry with
 * livemode:true AND at least one with livemode:false.  Single-flag
 * responses (all live or all test) return false.
 */
export function detectLivemodeMix(records: unknown[]): boolean {
  let hasLive = false;
  let hasTest = false;
  for (const r of records) {
    if (r !== null && typeof r === "object" && "livemode" in (r as object)) {
      const lm = (r as Record<string, unknown>)["livemode"];
      if (lm === true) hasLive = true;
      else if (lm === false) hasTest = true;
    }
    if (hasLive && hasTest) return true;
  }
  return false;
}

/**
 * Returns a warning hint string when mixed livemode records are detected,
 * or null when no mix is present.
 */
export function livemodeMixWarning(records: unknown[]): string | null {
  if (!detectLivemodeMix(records)) return null;
  return "Warning: response contains both test (livemode:false) and live (livemode:true) records. Verify your account context.";
}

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
  const nodeVal =
    typeof process !== "undefined" && process.env?.HUGR_TOKEN_BUDGET;
  if (nodeVal) {
    const n = Number(nodeVal);
    if (Number.isFinite(n) && n > 0) return n;
  }
  if (detail === "detailed") return TOKEN_BUDGET_DETAILED;
  if (detail === "concise") return TOKEN_BUDGET_CONCISE;
  throw new Error(`Invalid detail level: ${JSON.stringify(detail)}`);
}

export function getMaxResults(detail: DetailLevel): number {
  if (detail === "detailed") return MAX_RESULTS_DETAILED;
  if (detail === "concise") return MAX_RESULTS_DEFAULT;
  throw new Error(`Invalid detail level: ${JSON.stringify(detail)}`);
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

  const PAGINATION_HINT_RESERVE = 120;
  const maxChars = Math.max(0, effectiveBudget * CHARS_PER_TOKEN - PAGINATION_HINT_RESERVE);
  const lines = content.split("\n");
  let result = "";
  let keptLines = 0;

  for (const line of lines) {
    const addition = keptLines > 0 ? line.length + 1 : line.length;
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

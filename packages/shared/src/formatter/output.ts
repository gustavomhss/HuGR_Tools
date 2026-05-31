// SS-008, SS-009, SS-010: Output formatter — CSV (RFC 4180), YAML, token budget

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

// --- YAML (minimal, 2-space indent) ---

export function formatYAML(data: unknown, indent: number = 0): string {
  const prefix = "  ".repeat(indent);

  if (data === null || data === undefined) return `${prefix}null`;
  if (typeof data === "string") return data.includes("\n")
    ? `|\n${data.split("\n").map((l) => `${prefix}  ${l}`).join("\n")}`
    : `${data}`;
  if (typeof data === "number" || typeof data === "boolean") return `${data}`;

  if (Array.isArray(data)) {
    if (data.length === 0) return "[]";
    return data
      .map((item) => {
        if (typeof item === "object" && item !== null && !Array.isArray(item)) {
          const entries = Object.entries(item);
          const firstEntry = entries[0];
          const rest = entries.slice(1);
          let result = `${prefix}- ${firstEntry![0]}: ${formatYAML(firstEntry![1], indent + 1)}`;
          for (const [key, val] of rest) {
            result += `\n${prefix}  ${key}: ${formatYAML(val, indent + 1)}`;
          }
          return result;
        }
        return `${prefix}- ${formatYAML(item, indent + 1)}`;
      })
      .join("\n");
  }

  if (typeof data === "object") {
    const entries = Object.entries(data as Record<string, unknown>);
    if (entries.length === 0) return "{}";
    return entries
      .map(([key, val]) => {
        if (typeof val === "object" && val !== null) {
          return `${prefix}${key}:\n${formatYAML(val, indent + 1)}`;
        }
        return `${prefix}${key}: ${formatYAML(val, indent + 1)}`;
      })
      .join("\n");
  }

  return String(data);
}

// --- Token budget ---

export function estimateTokens(text: string): number {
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
  // Use globalThis cast so this compiles under @cloudflare/workers-types without
  // pulling in @types/node (which would introduce incompatible Node globals into
  // the Workers-target build). Option B from FIX-2 / W16-MISC.
  const _gt = globalThis as { process?: { env?: Record<string, string> } };
  const nodeVal =
    typeof _gt.process !== "undefined" && _gt.process?.env?.["HUGR_TOKEN_BUDGET"];
  if (nodeVal) {
    const n = Number(nodeVal);
    if (Number.isFinite(n) && n > 0) return n;
  }
  if (detail === "detailed") return TOKEN_BUDGET_DETAILED;
  if (detail === "concise") return TOKEN_BUDGET_CONCISE;
  throw new Error(`Invalid detail level: ${JSON.stringify(detail)}`);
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

  // Truncate: keep chars within budget, append pagination hint
  const maxChars = effectiveBudget * CHARS_PER_TOKEN;
  const lines = content.split("\n");
  let result = "";
  let keptLines = 0;

  for (const line of lines) {
    if (result.length + line.length + 1 > maxChars - 100) break; // Reserve 100 chars for hint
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

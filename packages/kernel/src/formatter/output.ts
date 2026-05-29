// Output helpers — CSV formatting and token budget enforcement.

const CSV_DELIMITER = ",";
const CHARS_PER_TOKEN = 4;
const TOKEN_BUDGET_HARD_LIMIT = 5_000;
const TOKEN_BUDGET_DEFAULT = 2_000;
const TOKEN_BUDGET_DETAILED = 5_000;
const MAX_RESULTS_DEFAULT = 10;
const MAX_RESULTS_DETAILED = 50;

// --- CSV (RFC 4180) ---

function escapeCSVField(field: string): string {
  const s = String(field);
  if (s.includes(CSV_DELIMITER) || s.includes('"') || s.includes("\n")) {
    return '"' + s.replace(/"/g, '""') + '"';
  }
  return s;
}

export function formatCSV(
  rows: Array<Record<string, unknown>>,
  headers?: string[],
): string {
  if (rows.length === 0) {
    // If explicit headers are provided and there are no rows, emit the header line only.
    if (headers && headers.length > 0) {
      return headers.map(escapeCSVField).join(CSV_DELIMITER);
    }
    return "";
  }
  const effectiveHeaders = headers ?? Object.keys(rows[0]!);
  const headerLine = effectiveHeaders.map(escapeCSVField).join(CSV_DELIMITER);
  const dataLines = rows.map((row) =>
    effectiveHeaders.map((h) => escapeCSVField(String(row[h] ?? ""))).join(CSV_DELIMITER),
  );
  return [headerLine, ...dataLines].join("\n");
}

// --- Token budget ---

function estimateTokens(text: string): number {
  return Math.ceil(text.length / CHARS_PER_TOKEN);
}

export function getTokenBudget(env?: Record<string, unknown>): number {
  const val = env?.["HUGR_TOKEN_BUDGET"];
  if (typeof val === "string") {
    const n = parseInt(val, 10);
    if (!isNaN(n) && n > 0) return Math.min(n, TOKEN_BUDGET_HARD_LIMIT);
  }
  if (typeof val === "number" && val > 0) {
    return Math.min(val, TOKEN_BUDGET_HARD_LIMIT);
  }
  const detail = env?.["HUGR_DETAIL_LEVEL"];
  return detail === "detailed" ? TOKEN_BUDGET_DETAILED : TOKEN_BUDGET_DEFAULT;
}

export function getMaxResults(env?: Record<string, unknown>): number {
  const val = env?.["HUGR_MAX_RESULTS"];
  if (typeof val === "string") {
    const n = parseInt(val, 10);
    if (!isNaN(n) && n > 0) return n;
  }
  if (typeof val === "number" && val > 0) return val;
  const detail = env?.["HUGR_DETAIL_LEVEL"];
  return detail === "detailed" ? MAX_RESULTS_DETAILED : MAX_RESULTS_DEFAULT;
}

export function enforceTokenBudget(text: string, budget: number): string {
  const effectiveBudget = Math.min(budget, TOKEN_BUDGET_HARD_LIMIT);
  if (estimateTokens(text) <= effectiveBudget) return text;

  const PAGINATION_HINT_RESERVE = 80;
  const maxChars = Math.max(0, effectiveBudget * CHARS_PER_TOKEN - PAGINATION_HINT_RESERVE);
  const lines = text.split("\n");
  let result = "";
  let keptLines = 0;

  for (const line of lines) {
    const addition = keptLines > 0 ? line.length + 1 : line.length;
    if (result.length + addition > maxChars) break;
    result += (keptLines > 0 ? "\n" : "") + line;
    keptLines++;
  }

  result += "\n[output truncated — reduce scope or increase token budget]";
  return result;
}

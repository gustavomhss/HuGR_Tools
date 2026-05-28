// Datadog query value escaping utility
// Prevents query-language injection when user-provided strings
// are interpolated into Datadog search query syntax.

/**
 * Escapes a value for safe interpolation into Datadog query syntax.
 * Wraps in double quotes if the value contains metacharacters
 * (spaces, colons, parens, brackets, quotes, backslashes, wildcards).
 * Simple alphanumeric/hyphen/dot values pass through unquoted.
 */
export function escapeQueryValue(value: string): string {
  if (/[\s:()[\]"\\*?{}]/.test(value)) {
    const escaped = value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
    return `"${escaped}"`;
  }
  return value;
}

export const TIMEFRAME_MS: Record<string, number> = {
  "5m": 5 * 60_000,
  "15m": 15 * 60_000,
  "1h": 60 * 60_000,
  "6h": 6 * 60 * 60_000,
  "24h": 24 * 60 * 60_000,
  "7d": 7 * 24 * 60 * 60_000,
};

/**
 * Truncates text to a maximum length, appending "..." if truncated.
 */
export function truncate(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  return text.slice(0, maxLen - 3) + "...";
}

/**
 * Formats a timestamp string into a readable "YYYY-MM-DD HH:mm:ssZ" format.
 * Returns the original string if parsing fails.
 */
export function formatTimestamp(ts: string): string {
  try {
    const d = new Date(ts);
    if (isNaN(d.getTime())) return ts;
    return d.toISOString().replace("T", " ").slice(0, 19) + "Z";
  } catch {
    return ts;
  }
}

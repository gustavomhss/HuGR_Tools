// Dashboards shared helpers — formatting utilities

/**
 * Formats a timestamp (ISO string or Unix seconds) into readable "YYYY-MM-DD HH:mm:ssZ" format.
 * Returns the original value as string if parsing fails.
 */
export function formatTimestamp(ts: string | number): string {
  try {
    const d = typeof ts === "number" ? new Date(ts * 1000) : new Date(ts);
    if (isNaN(d.getTime())) return String(ts);
    return d.toISOString().replace("T", " ").slice(0, 19) + "Z";
  } catch {
    return String(ts);
  }
}

/**
 * Truncates text to a maximum length, appending "..." if truncated.
 */
export function truncate(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  return text.slice(0, maxLen - 3) + "...";
}

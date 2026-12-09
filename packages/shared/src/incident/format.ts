// Formatting helpers for decision sentences and markdown evidence.

const ZERO_DECIMAL = new Set(["bif", "clp", "djf", "gnf", "jpy", "kmf", "krw", "mga", "pyg", "rwf", "ugx", "vnd", "vuv", "xaf", "xof", "xpf"]);

/** Minor units → major units for a currency. */
export function toMajor(minor: number, currency: string): number {
  return ZERO_DECIMAL.has(currency.toLowerCase()) ? minor : minor / 100;
}

export function money(minor: number, currency = "usd"): string {
  const major = toMajor(minor, currency);
  const cur = currency.toUpperCase();
  const digits = ZERO_DECIMAL.has(currency.toLowerCase()) || Math.abs(major) >= 1000 || Number.isInteger(major) ? 0 : 2;
  const n = major.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return cur === "USD" ? `$${n}` : `${n} ${cur}`;
}

export const pct = (x: number, digits = 0): string => `${(x * 100).toFixed(digits)}%`;

export function iso(epochSec: number | null | undefined): string | null {
  return epochSec === null || epochSec === undefined ? null : new Date(epochSec * 1000).toISOString();
}

/** "14:05Z" */
export function hhmm(epochSec: number): string {
  return new Date(epochSec * 1000).toISOString().slice(11, 16) + "Z";
}

/** "14:05–14:40Z" */
export function range(startSec: number, endSec: number): string {
  return `${hhmm(startSec).slice(0, 5)}–${hhmm(endSec)}`;
}

export function duration(sec: number): string {
  const s = Math.abs(Math.round(sec));
  if (s < 90) return `${s}s`;
  if (s < 5400) return `${Math.round(s / 60)}m`;
  if (s < 172800) return `${(s / 3600).toFixed(1)}h`;
  return `${(s / 86400).toFixed(1)}d`;
}

export function mdTable(headers: string[], rows: Array<Array<string | number>>): string {
  if (rows.length === 0) return "_none_";
  const esc = (v: string | number): string => String(v).replace(/\|/g, "\\|").replace(/\n/g, " ");
  return [
    `| ${headers.join(" | ")} |`,
    `| ${headers.map(() => "---").join(" | ")} |`,
    ...rows.map((r) => `| ${r.map(esc).join(" | ")} |`),
  ].join("\n");
}

/** Top-N entries of a count map, descending. */
export function topN(counts: Record<string, number>, n = 5): Array<[string, number]> {
  return Object.entries(counts)
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
    .slice(0, n);
}

export function inc(map: Record<string, number>, key: string, by = 1): void {
  map[key] = (map[key] ?? 0) + by;
}

/** "14:05Z" when within 24h of `nowSec`, else "12-06 14:05Z". */
export function when(epochSec: number, nowSec: number): string {
  const isoStr = new Date(epochSec * 1000).toISOString();
  return nowSec - epochSec < 86400 ? `${isoStr.slice(11, 16)}Z` : `${isoStr.slice(5, 10)} ${isoStr.slice(11, 16)}Z`;
}

// Stable, order-independent fingerprints for "have we seen this incident shape before?".

/** Canonical JSON: sorted keys, finite numbers rounded to 3 decimals. */
export function canonicalize(value: unknown): string {
  if (value === null || value === undefined) return "null";
  if (typeof value === "number") return Number.isFinite(value) ? String(Math.round(value * 1000) / 1000) : "null";
  if (typeof value === "string" || typeof value === "boolean") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(",")}]`;
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalize(v)}`).join(",")}}`;
  }
  return JSON.stringify(String(value));
}

/** FNV-1a 32-bit with a seed. */
function fnv1a(str: string, seed: number): number {
  let h = seed >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** 64-bit (two seeded FNV-1a) hex hash of the canonical form. */
export function stableHash(value: unknown): string {
  const s = canonicalize(value);
  return fnv1a(s, 0x811c9dc5).toString(16).padStart(8, "0") + fnv1a(s, 0x01000193 ^ 0x9e3779b9).toString(16).padStart(8, "0");
}

/**
 * Quantized mix signature: top-K keys by share, shares rounded to `step`.
 * Small fluctuations (e.g. 41% vs 44%) map to the same signature.
 */
export function mixSignature(counts: Record<string, number>, topK = 4, step = 0.1): string[] {
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  if (total <= 0) return [];
  return Object.entries(counts)
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
    .slice(0, topK)
    .map(([k, v]) => `${k}:${(Math.round(v / total / step) * step).toFixed(1)}`);
}

/** Hour-of-day band (UTC, 4h bands) — recurrence often follows batch/cron schedules. */
export function hourBand(epochSec: number | null | undefined): string {
  if (epochSec === null || epochSec === undefined) return "none";
  const h = new Date(epochSec * 1000).getUTCHours();
  const lo = Math.floor(h / 4) * 4;
  return `${String(lo).padStart(2, "0")}-${String(lo + 4).padStart(2, "0")}Z`;
}

export interface Fingerprint {
  /** `<tool-prefix>:<16-hex>` */
  id: string;
  /** The quantized features that were hashed (so humans can diff two fingerprints). */
  features: Record<string, unknown>;
}

export function buildFingerprint(prefix: string, features: Record<string, unknown>): Fingerprint {
  return { id: `${prefix}:${stableHash(features)}`, features };
}

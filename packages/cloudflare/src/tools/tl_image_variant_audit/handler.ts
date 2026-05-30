import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { CloudflareClient } from "../../adapter/client";
import { ImageVariantAuditInput } from "./schema.js";
import type {
  ImageVariantAuditParams,
  VariantEntry,
  ConflictEntry,
  CapacityProjection,
  ProposedDimension,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/cloudflare-output.js";
import { noDataError } from "../../adapter/cloudflare-errors.js";

// Suppress unused import warning — ImageVariantAuditInput used for schema reference
void ImageVariantAuditInput;

// ─── Internal API response types ────────────────────────────────

interface VariantData {
  id: string;
  options: { fit: string; metadata: string; width: number; height: number; neverRequireSignedURLs: boolean };
  neverRequireSignedURLs: boolean;
}

interface VariantsApiResult {
  variants: Record<string, VariantData>;
}

interface KeysApiResult {
  keys: Array<{ name: string; value: string }>;
}

interface StatsApiResult {
  count: { allowed: number; current: number };
}

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchVariants(ctx: ToolContext<CloudflareClient>, accountId: string): Promise<VariantsApiResult> {
  const resp = await ctx.provider.get<VariantsApiResult>(
    `/accounts/${accountId}/images/v1/variants`,
  );
  return resp.result;
}

async function fetchSigningKeys(ctx: ToolContext<CloudflareClient>, accountId: string): Promise<KeysApiResult> {
  const resp = await ctx.provider.get<KeysApiResult>(
    `/accounts/${accountId}/images/v1/keys`,
  );
  return resp.result;
}

async function fetchUsageStats(ctx: ToolContext<CloudflareClient>, accountId: string): Promise<StatsApiResult | null> {
  const resp = await ctx.provider.get<StatsApiResult>(
    `/accounts/${accountId}/images/v1/stats`,
  );
  return resp.result;
}

// ─── Compute helpers ─────────────────────────────────────────────

function computeCapacityProjection(
  statsResult: StatsApiResult | null,
  proposedCount: number,
): CapacityProjection {
  if (!statsResult?.count) {
    return { current: null, allowed: null, remaining: null, projectedAfterRollout: null, capacitySufficient: null, statsUnavailable: true };
  }
  const { allowed, current } = statsResult.count;
  const remaining = allowed - current;
  const projectedAfterRollout = current + proposedCount;
  return { current, allowed, remaining, projectedAfterRollout, capacitySufficient: projectedAfterRollout <= allowed, statsUnavailable: false };
}

function deriveConflicts(existingVariants: VariantEntry[], proposedNames: string[]): ConflictEntry[] {
  return proposedNames
    .map((name) => ({
      proposed_name: name,
      conflict: existingVariants.some((v) => v.id === name),
      status: (existingVariants.some((v) => v.id === name) ? "CONFLICT" : "AVAILABLE") as "CONFLICT" | "AVAILABLE",
    }))
    .sort((a, b) => (a.status === b.status ? 0 : a.status === "CONFLICT" ? -1 : 1));
}

// ─── Output builders ─────────────────────────────────────────────

function buildCapacitySection(projection: CapacityProjection): string {
  if (projection.statsUnavailable) {
    return ["Current: N/A", "Allowed: N/A", "Remaining: N/A", "Projected After Rollout: N/A", "Capacity Sufficient: N/A"].join("\n");
  }
  return [
    `Current: ${projection.current}`,
    `Allowed: ${projection.allowed}`,
    `Remaining: ${projection.remaining}`,
    `Projected After Rollout: ${projection.projectedAfterRollout}`,
    `Capacity Sufficient: ${projection.capacitySufficient}`,
  ].join("\n");
}

function buildAuditContent(
  params: ImageVariantAuditParams,
  existingVariants: VariantEntry[],
  namingConflicts: ConflictEntry[],
  signingKeys: Array<{ name: string; value: string }>,
  capacityProjection: CapacityProjection,
): string {
  const contextLine = `Image variant audit for account ${params.account_id}: ${existingVariants.length} existing variants, ${params.proposed_variant_names.length} proposed, ${signingKeys.length} signing key(s)`;

  const variantRows: Record<string, string>[] = existingVariants.map((v) => ({
    "Variant ID": v.id,
    "Fit": v.fit,
    "Width": String(v.width),
    "Height": String(v.height),
    "Signed URLs Required": v.neverRequireSignedURLs ? "No" : "Yes",
  }));
  const variantsTable = variantRows.length > 0
    ? formatCSV(["Variant ID", "Fit", "Width", "Height", "Signed URLs Required"], variantRows)
    : "(no existing variants)";

  const conflictRows: Record<string, string>[] = namingConflicts.map((e) => ({
    "Proposed Name": e.proposed_name,
    "Status": e.status,
  }));
  const conflictTable = formatCSV(["Proposed Name", "Status"], conflictRows);

  const keyRows: Record<string, string>[] = signingKeys.map((k) => ({
    "Key Name": k.name,
  }));
  const keysTable = keyRows.length > 0
    ? formatCSV(["Key Name"], keyRows)
    : "(no signing keys)";

  const sections: string[] = [
    contextLine,
    `\n## Existing Variants\n${variantsTable}`,
    `\n## Naming Conflict Check\n${conflictTable}`,
    `\n## Signing Keys\n${keysTable}`,
    `\n## Capacity Overview\n${buildCapacitySection(capacityProjection)}`,
  ];

  const dimensions: ProposedDimension[] = (params.proposed_dimensions ?? []) as ProposedDimension[];
  if (dimensions.length > 0) {
    const specRows: Record<string, string>[] = dimensions.map((d) => {
      const conflict = namingConflicts.find((e) => e.proposed_name === d.name);
      return {
        "Proposed Name": d.name,
        "Width": String(d.width),
        "Height": String(d.height),
        "Fit": d.fit,
        "Conflict": conflict?.status ?? "UNKNOWN",
      };
    });
    sections.push(`\n## Variant Specification (Proposed)\n${formatCSV(["Proposed Name", "Width", "Height", "Fit", "Conflict"], specRows)}`);
  }

  return sections.join("\n");
}

function buildHints(
  conflictCount: number,
  keyCount: number,
  projection: CapacityProjection,
  degraded: string[],
): string[] {
  const hints: string[] = [
    "Variant IDs are globally unique per account; a CONFLICT status means the proposed name is already taken and the rollout will overwrite or collide with the existing variant.",
    "Signing keys enable signed URL delivery for private image access; an account with no signing keys cannot protect variants with neverRequireSignedURLs=false.",
    "Cloudflare Images usage statistics track image file count, not variant count; variants are configuration-only and do not consume image storage slots.",
    "Variant fit modes: scale-down=shrink only, contain=fit within box preserving aspect ratio, cover=fill box cropping excess, crop=crop to exact dimensions, pad=fill box with padding.",
  ];
  if (conflictCount > 0) {
    hints.push(`${conflictCount} proposed variant name(s) already exist and will conflict with the rollout — rename these before proceeding.`);
  }
  if (keyCount === 0) {
    hints.push("No signing keys found on this account; signed URL delivery for new variants requiring authentication will not be available until a key is created.");
  }
  if (projection.capacitySufficient === false) {
    hints.push(`Projected image count after rollout (${projection.projectedAfterRollout}) exceeds account plan limit (${projection.allowed}); contact Cloudflare support or upgrade plan before proceeding.`);
  }
  if (projection.statsUnavailable) {
    hints.push("Usage statistics were unavailable; capacity projection could not be computed — verify account plan limits manually before rollout.");
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }
  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

export const imageVariantAuditHandler = async (
  rawParams: ImageVariantAuditParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as ImageVariantAuditParams;

  // Step 1: Fetch data (parallel — Tier B)
  const [r1, r2, r3] = await Promise.allSettled([
    fetchVariants(ctx, params.account_id),
    fetchSigningKeys(ctx, params.account_id),
    fetchUsageStats(ctx, params.account_id),
  ]);

  // c1 and c2 are CRITICAL — raise on failure
  if (r1.status === "rejected") throw noDataError("CloudflareImage", "image variant audit");
  if (r2.status === "rejected") throw noDataError("CloudflareImage", "signing keys lookup");

  // c3 is ENRICHMENT — degrade gracefully
  const degraded: string[] = [];
  if (r3.status === "rejected") degraded.push("UsageStats");

  // Step 2: Transform — t1: extract existing variants
  const variantsMap = r1.value?.variants ?? {};
  const existingVariants: VariantEntry[] = Object.entries(variantsMap)
    .map(([id, v]) => ({ id, fit: v.options.fit, width: v.options.width, height: v.options.height, metadata: v.options.metadata, neverRequireSignedURLs: v.neverRequireSignedURLs }))
    .sort((a, b) => a.id.localeCompare(b.id));

  // t2: compute naming conflict report
  const namingConflictReport = deriveConflicts(existingVariants, params.proposed_variant_names);

  // t3: extract signing keys
  const signingKeys = r2.value?.keys ?? [];

  // t4 + t5: extract stats and compute capacity projection
  const statsResult = r3.status === "fulfilled" ? r3.value : null;
  const capacityProjection = computeCapacityProjection(statsResult, params.proposed_variant_names.length);

  // t6: conflict summary
  const conflictCount = namingConflictReport.filter((e) => e.conflict).length;

  // Step 3: Format output
  const maxResults = getMaxResults("concise");
  const totalVariants = existingVariants.length;
  const shownVariants = existingVariants.slice(0, maxResults);

  const content = buildAuditContent(params, shownVariants, namingConflictReport, signingKeys, capacityProjection);
  const budget = getTokenBudget("concise", ctx.env);
  const { content: trimmed, pagination } = enforceTokenBudget(content, budget, totalVariants, shownVariants.length, 0);

  // Step 4: Hints
  const hints = buildHints(conflictCount, signingKeys.length, capacityProjection, degraded);

  return { content: trimmed, hints, pagination };
};

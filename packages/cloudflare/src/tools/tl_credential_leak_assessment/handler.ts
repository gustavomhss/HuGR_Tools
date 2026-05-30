import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type {
  CredentialLeakAssessmentParams,
  DetectionItem,
  TokenValidationConfigItem,
  RateLimitItem,
  AssessmentResult,
} from "./types.js";
import { formatCSV } from "../../adapter/cloudflare-output.js";
import { enforceTokenBudget, getTokenBudget, getMaxResults } from "../../adapter/cloudflare-output.js";
import { noDataError } from "../../adapter/cloudflare-errors.js";
import type { CloudflareClient, CloudflareResponse } from "../../adapter/client";

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchDetections(
  ctx: ToolContext<CloudflareClient>,
  params: CredentialLeakAssessmentParams,
): Promise<CloudflareResponse<DetectionItem[]>> {
  const queryParams: Record<string, string> = {
    page: String(params.page ?? 1),
    per_page: String(params.per_page ?? 20),
  };
  return ctx.provider.get<DetectionItem[]>(
    `/zones/${params.zone_id}/leaked-credential-checks/detections`,
    queryParams,
  );
}

async function fetchTokenValidationConfig(
  ctx: ToolContext<CloudflareClient>,
  zoneId: string,
): Promise<CloudflareResponse<TokenValidationConfigItem[]>> {
  return ctx.provider.get<TokenValidationConfigItem[]>(
    `/zones/${zoneId}/token_validation/config`,
  );
}

async function fetchRateLimits(
  ctx: ToolContext<CloudflareClient>,
  zoneId: string,
): Promise<CloudflareResponse<RateLimitItem[]>> {
  return ctx.provider.get<RateLimitItem[]>(
    `/zones/${zoneId}/rate_limits`,
  );
}

// ─── Filter helpers ──────────────────────────────────────────────

function filterDetections(
  items: DetectionItem[],
  endpointPath: string | undefined,
): DetectionItem[] {
  if (!endpointPath) return items;
  return items.filter(
    (d) =>
      d.username_expression.includes(endpointPath) ||
      d.password_expression.includes(endpointPath),
  );
}

function filterTokenConfigs(
  items: TokenValidationConfigItem[],
  endpointPath: string | undefined,
): TokenValidationConfigItem[] {
  if (!endpointPath) return items;
  return items.filter(
    (c) => c.path === endpointPath || endpointPath.startsWith(c.path),
  );
}

function filterRateLimits(
  items: RateLimitItem[],
  endpointPath: string | undefined,
): RateLimitItem[] {
  if (!endpointPath) return items;
  return items.filter((r) => r.match.request.url.value.includes(endpointPath));
}

// ─── Compute helpers ─────────────────────────────────────────────

function computeAssessment(
  filteredDetections: DetectionItem[],
  matchingTokenConfigs: TokenValidationConfigItem[],
  matchingRateLimits: RateLimitItem[],
): AssessmentResult {
  const detectionCount = filteredDetections.length;
  const tokenValidationEnabled =
    matchingTokenConfigs.length > 0 && matchingTokenConfigs.some((c) => c.enabled === true);
  const rateLimitPresent =
    matchingRateLimits.length > 0 && matchingRateLimits.some((r) => r.enabled === true);
  const rateLimitAdequate =
    rateLimitPresent && matchingRateLimits.some((r) => r.threshold <= 100 && r.period <= 60);

  let verdict: AssessmentResult["verdict"];
  if (detectionCount === 0) {
    verdict = "NO_DETECTIONS";
  } else if (tokenValidationEnabled && rateLimitAdequate) {
    verdict = "POSSIBLE_FALSE_POSITIVE";
  } else if (!tokenValidationEnabled && !rateLimitAdequate) {
    verdict = "LIKELY_BREACH";
  } else {
    verdict = "INCONCLUSIVE";
  }

  const recommendations: string[] = [];
  if (!tokenValidationEnabled && detectionCount > 0) {
    recommendations.push(
      "Enable token validation on the auth endpoint to block future compromised credential usage",
    );
  }
  if (!rateLimitAdequate && detectionCount > 0) {
    recommendations.push(
      "Tighten rate limits on the auth endpoint (recommend threshold <= 100 per 60 seconds) to reduce credential stuffing exposure",
    );
  }

  return {
    detectionCount,
    tokenValidationEnabled,
    rateLimitPresent,
    rateLimitAdequate,
    verdict,
    recommendations,
  };
}

// ─── Output helpers ──────────────────────────────────────────────

function formatAssessmentKV(assessment: AssessmentResult): string {
  const lines = [
    `Detection Count: ${assessment.detectionCount}`,
    `Token Validation Enabled: ${assessment.tokenValidationEnabled}`,
    `Rate Limit Present: ${assessment.rateLimitPresent}`,
    `Rate Limit Adequate: ${assessment.rateLimitAdequate}`,
    `Verdict: ${assessment.verdict}`,
  ];
  if (assessment.recommendations.length > 0) {
    lines.push("Recommendations:");
    for (const rec of assessment.recommendations) {
      lines.push(`  - ${rec}`);
    }
  }
  return lines.join("\n");
}

function buildHints(
  assessment: AssessmentResult,
  degraded: string[],
  zoneId: string,
): string[] {
  const hints: string[] = [
    "Leaked credential checks match username and password patterns in requests against known breach databases. A detection indicates a matching pattern was observed in traffic, not necessarily a confirmed breach.",
    "Token validation enforcement requires an active config entry with enabled=true on the target endpoint path. Configs present but disabled do not protect the endpoint.",
    "Rate limit adequacy is evaluated by threshold per period. A threshold above 100 requests per 60 seconds against an auth endpoint is generally considered inadequate for credential stuffing protection.",
  ];

  if (assessment.detectionCount > 0 && !assessment.tokenValidationEnabled) {
    hints.push(
      `${assessment.detectionCount} detection(s) found with no active token validation on the auth endpoint — the endpoint is unprotected against compromised credential replay`,
    );
  }
  if (assessment.detectionCount > 0 && !assessment.rateLimitAdequate) {
    hints.push(
      `${assessment.detectionCount} detection(s) found with no adequate rate limit rule — high-volume credential stuffing is not being throttled`,
    );
  }
  if (assessment.verdict === "LIKELY_BREACH") {
    hints.push(
      "Assessment verdict: LIKELY_BREACH — initiate credential rotation for affected users and consider immediate rate limit enforcement",
    );
  }
  if (assessment.verdict === "POSSIBLE_FALSE_POSITIVE") {
    hints.push(
      "Assessment verdict: POSSIBLE_FALSE_POSITIVE — token validation and rate limiting are active; detections may reflect benign traffic matching breach patterns",
    );
  }
  if (assessment.verdict === "NO_DETECTIONS") {
    hints.push(
      `No detections found — verify that the leaked credential check feature is enabled for this zone via /zones/${zoneId}/leaked-credential-checks`,
    );
  }
  if (assessment.detectionCount > 0 && assessment.verdict === "INCONCLUSIVE") {
    hints.push(
      "Assessment is inconclusive — partial protections are in place but the configuration is incomplete; review each recommendation in the Breach Assessment section",
    );
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  return hints;
}

// ─── Handler ─────────────────────────────────────────────────────

export const credentialLeakAssessmentHandler = async (
  rawParams: CredentialLeakAssessmentParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as CredentialLeakAssessmentParams;

  // ── Step 1: Fetch data ──────────────────────────────────────
  const [r1, r2, r3] = await Promise.allSettled([
    fetchDetections(ctx, params),
    fetchTokenValidationConfig(ctx, params.zone_id),
    fetchRateLimits(ctx, params.zone_id),
  ]);

  if (r1.status === "rejected") throw noDataError("ApiShield", "leaked credential detections");

  const degraded: string[] = [];
  const tokenConfigResult = r2.status === "fulfilled" ? r2.value.result : null;
  const rateLimitsResult = r3.status === "fulfilled" ? r3.value.result : null;
  if (r2.status === "rejected") degraded.push("TokenValidationConfig");
  if (r3.status === "rejected") degraded.push("RateLimits");

  // ── Step 2: Transform ───────────────────────────────────────
  const allDetections: DetectionItem[] = r1.value.result ?? [];
  const filteredDetections = filterDetections(allDetections, params.endpoint_path);
  const allTokenConfigs: TokenValidationConfigItem[] = tokenConfigResult ?? [];
  const matchingTokenConfigs = filterTokenConfigs(allTokenConfigs, params.endpoint_path);
  const allRateLimits: RateLimitItem[] = rateLimitsResult ?? [];
  const matchingRateLimits = filterRateLimits(allRateLimits, params.endpoint_path);
  const assessment = computeAssessment(filteredDetections, matchingTokenConfigs, matchingRateLimits);

  // ── Step 3: Format output ───────────────────────────────────
  const maxResults = getMaxResults("concise");
  const total = filteredDetections.length;
  const shown = filteredDetections.slice(0, maxResults);

  const endpointFilter = params.endpoint_path ?? "none";
  const contextLine = `Showing ${shown.length} credential detections for zone ${params.zone_id} — endpoint filter: ${endpointFilter}`;

  const detectionHeaders = ["Detection ID", "Username Expression", "Password Expression", "Score"];
  const detectionRows: Record<string, string>[] = shown.map((d) => ({
    "Detection ID": d.id,
    "Username Expression": d.username_expression,
    "Password Expression": d.password_expression,
    "Score": String(d.score),
  }));
  const detectionCsv = formatCSV(detectionHeaders, detectionRows);

  const tokenHeaders = ["Config ID", "Hostname", "Path", "Action", "Enabled"];
  const tokenRows: Record<string, string>[] = matchingTokenConfigs.map((c) => ({
    "Config ID": c.id,
    "Hostname": c.hostname,
    "Path": c.path,
    "Action": c.action,
    "Enabled": String(c.enabled),
  }));
  const tokenCsv = formatCSV(tokenHeaders, tokenRows);

  const rateLimitHeaders = ["Rule ID", "URL Match Pattern", "Threshold", "Period (s)", "Action Mode", "Enabled"];
  const rateLimitRows: Record<string, string>[] = matchingRateLimits.map((r) => ({
    "Rule ID": r.id,
    "URL Match Pattern": r.match.request.url.value,
    "Threshold": String(r.threshold),
    "Period (s)": String(r.period),
    "Action Mode": r.action.mode,
    "Enabled": String(r.enabled),
  }));
  const rateLimitCsv = formatCSV(rateLimitHeaders, rateLimitRows);

  const sections = [
    contextLine,
    "",
    "### Leaked Credential Detections",
    detectionCsv || "(no detections matched filter)",
    "",
    "### Token Validation Configuration",
    tokenCsv || "(no token validation config available)",
    "",
    "### Rate Limit Rules",
    rateLimitCsv || "(no rate limit rules available)",
    "",
    "### Breach Assessment",
    formatAssessmentKV(assessment),
  ];
  const content = sections.join("\n");

  const budget = getTokenBudget("concise", ctx.env);
  const { content: trimmed, pagination } = enforceTokenBudget(
    content, budget, total, shown.length, 0,
  );

  // ── Step 4: Hints ───────────────────────────────────────────
  const hints = buildHints(assessment, degraded, params.zone_id);

  return { content: trimmed, hints, pagination };
};

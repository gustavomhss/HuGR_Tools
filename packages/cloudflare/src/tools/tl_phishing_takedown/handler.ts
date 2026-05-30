import type { ToolContext, ToolResult } from "@hugr/kernel/tool";
import type { CloudflareClient } from "../../adapter/client";
import type {
  PhishingTakedownParams,
  AlertDetails,
  LatestScan,
  ScanEvidence,
  RegistrarInfo,
} from "./types.js";
import { enforceTokenBudget, getTokenBudget } from "../../adapter/cloudflare-output.js";
import { noDataError } from "../../adapter/cloudflare-errors.js";

// ─── Internal API response types ─────────────────────────────────

interface BrandProtectionAlert {
  id: string;
  url: string;
  domain: string;
  match_confidence: number;
  logo_match_score: number;
  status: string;
  created_at: string;
}

interface UrlScanTask {
  uuid: string;
  url: string;
  time: string;
  visibility: string;
}

interface UrlScanDetailResult {
  task: { uuid: string; url: string; time: string };
  page: {
    domain: string;
    ip: string;
    url: string;
    country: string;
    server: string;
    asn: string;
    asnname: string;
  };
  verdicts: {
    overall: { malicious: boolean; score: number; categories: string[] };
  };
  screenshotURL: string;
}

interface WhoisResult {
  domain: string;
  registrar: string;
  registrant_org: string;
  registrant_email: string;
  registrant_country: string;
  created_date: string;
  expires_date: string;
  nameservers: string[];
  abuse_email: string;
}

// ─── Fetch helpers ───────────────────────────────────────────────

async function fetchBrandProtectionAlerts(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
  alertId: string,
): Promise<BrandProtectionAlert[]> {
  const resp = await ctx.provider.get<BrandProtectionAlert[]>(
    `/accounts/${accountId}/brand-protection/alerts`,
    { id: alertId },
  );
  return resp.result ?? [];
}

async function fetchUrlScanHistory(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
  domain: string,
  limit: number,
): Promise<{ tasks: UrlScanTask[] }> {
  const resp = await ctx.provider.get<{ tasks: UrlScanTask[] }>(
    `/accounts/${accountId}/urlscanner/scan`,
    { url_hostname: domain, per_page: String(limit) },
  );
  return resp.result ?? { tasks: [] };
}

async function fetchUrlScanDetail(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
  scanId: string,
): Promise<UrlScanDetailResult> {
  const resp = await ctx.provider.get<UrlScanDetailResult>(
    `/accounts/${accountId}/urlscanner/scan/${scanId}`,
  );
  return resp.result;
}

async function fetchWhois(
  ctx: ToolContext<CloudflareClient>,
  accountId: string,
  domain: string,
): Promise<WhoisResult | null> {
  const resp = await ctx.provider.get<WhoisResult | null>(
    `/accounts/${accountId}/intel/whois`,
    { domain },
  );
  return resp.result;
}

// ─── Derive helpers ──────────────────────────────────────────────

function deriveAlertDetails(
  alerts: BrandProtectionAlert[],
  alertId: string,
): AlertDetails | null {
  const item = alerts.find((a) => a.id === alertId);
  if (!item) return null;
  return {
    id: item.id,
    url: item.url,
    domain: item.domain,
    matchConfidence: item.match_confidence,
    logoMatchScore: item.logo_match_score,
    status: item.status,
    createdAt: item.created_at,
  };
}

function deriveLatestScan(tasks: UrlScanTask[]): LatestScan | null {
  if (!tasks || tasks.length === 0) return null;
  const sorted = [...tasks].sort(
    (a, b) => new Date(b.time).getTime() - new Date(a.time).getTime(),
  );
  const latest = sorted[0]!;
  return { scanId: latest.uuid, url: latest.url, time: latest.time };
}

function deriveScanEvidence(resp: UrlScanDetailResult): ScanEvidence {
  const r = resp;
  return {
    scanId: r.task.uuid,
    scanUrl: r.task.url,
    scanTime: r.task.time,
    screenshotURL: r.screenshotURL ?? null,
    ip: r.page?.ip ?? null,
    server: r.page?.server ?? null,
    asn: r.page?.asn ?? null,
    asnName: r.page?.asnname ?? null,
    country: r.page?.country ?? null,
    malicious: r.verdicts?.overall?.malicious ?? false,
    verdictScore: r.verdicts?.overall?.score ?? 0,
    categories: r.verdicts?.overall?.categories ?? [],
  };
}

function deriveRegistrarInfo(whoisResult: WhoisResult | null): RegistrarInfo {
  if (!whoisResult) {
    return {
      available: false,
      registrar: null,
      abuseContact: null,
      registrantOrg: null,
      registrantEmail: null,
      registrantCountry: null,
      createdDate: null,
      expiresDate: null,
      nameservers: [],
    };
  }
  const r = whoisResult;
  return {
    available: true,
    registrar: r.registrar ?? null,
    abuseContact: r.abuse_email ?? "Not found",
    registrantOrg: r.registrant_org ?? null,
    registrantEmail: r.registrant_email ?? null,
    registrantCountry: r.registrant_country ?? null,
    createdDate: r.created_date ?? null,
    expiresDate: r.expires_date ?? null,
    nameservers: r.nameservers ?? [],
  };
}

// ─── Format helpers ──────────────────────────────────────────────

function formatBrandAlertSection(alert: AlertDetails): string {
  return [
    "## Brand Alert Summary",
    `Alert ID:         ${alert.id}`,
    `Domain:           ${alert.domain}`,
    `URL:              ${alert.url}`,
    `Status:           ${alert.status}`,
    `Match Confidence: ${alert.matchConfidence}%`,
    `Logo Match Score: ${alert.logoMatchScore}%`,
    `Created At:       ${alert.createdAt}`,
  ].join("\n");
}

function formatScanEvidenceSection(scan: ScanEvidence | null): string {
  if (!scan) return "## URL Scan Evidence\nNo prior scan available";
  return [
    "## URL Scan Evidence",
    `Scan ID:        ${scan.scanId}`,
    `Scanned URL:    ${scan.scanUrl}`,
    `Scan Time:      ${scan.scanTime}`,
    `Screenshot URL: ${scan.screenshotURL ?? "N/A"}`,
    `IP Address:     ${scan.ip ?? "N/A"}`,
    `Server:         ${scan.server ?? "N/A"}`,
    `ASN:            ${scan.asn ?? "N/A"} (${scan.asnName ?? "Unknown"})`,
    `Country:        ${scan.country ?? "N/A"}`,
    `Malicious:      ${scan.malicious}`,
    `Verdict Score:  ${scan.verdictScore}`,
    `Categories:     ${scan.categories.join(", ") || "None"}`,
  ].join("\n");
}

function formatWhoisSection(whois: RegistrarInfo): string {
  if (!whois.available) return "## WHOIS & Registrar Information\nUnavailable";
  return [
    "## WHOIS & Registrar Information",
    `Registrar:          ${whois.registrar ?? "N/A"}`,
    `Abuse Contact:      ${whois.abuseContact ?? "Not found"}`,
    `Registrant Org:     ${whois.registrantOrg ?? "N/A"}`,
    `Registrant Email:   ${whois.registrantEmail ?? "N/A"}`,
    `Registrant Country: ${whois.registrantCountry ?? "N/A"}`,
    `Created Date:       ${whois.createdDate ?? "N/A"}`,
    `Expires Date:       ${whois.expiresDate ?? "N/A"}`,
    `Nameservers:        ${whois.nameservers.join(", ") || "N/A"}`,
  ].join("\n");
}

function formatTakedownSummary(
  alert: AlertDetails,
  scan: ScanEvidence | null,
  whois: RegistrarInfo,
): string {
  const items = [
    `- Domain under investigation: ${alert.domain}`,
    `- Alert status: ${alert.status}`,
    `- Brand impersonation confidence: ${alert.matchConfidence}%`,
    `- Logo similarity score: ${alert.logoMatchScore}%`,
    scan
      ? `- URL scan evidence: available (scan ${scan.scanId})`
      : "- URL scan evidence: not available",
    `- WHOIS data: ${whois.available ? "available" : "unavailable"}`,
    whois.available && whois.registrar
      ? `- Target registrar for takedown: ${whois.registrar}`
      : "- Target registrar: unknown",
    whois.available && whois.abuseContact && whois.abuseContact !== "Not found"
      ? `- Abuse contact: ${whois.abuseContact}`
      : "- Abuse contact: not found",
  ];
  return ["## Takedown Package Summary", ...items].join("\n");
}

// ─── Handler ─────────────────────────────────────────────────────

export const phishingTakedownHandler = async (
  rawParams: PhishingTakedownParams,
  ctx: ToolContext<CloudflareClient>,
): Promise<ToolResult> => {
  const params = rawParams as unknown as PhishingTakedownParams;

  // ── Step 1: Fetch c1 (brand protection alerts) ───────────────
  const alerts = await fetchBrandProtectionAlerts(ctx, params.account_id, params.alert_id);
  const alertDetails = deriveAlertDetails(alerts, params.alert_id);
  if (!alertDetails) throw noDataError("brand protection alert", params.alert_id);

  // ── Step 2: Fetch c2 and c4 in parallel ──────────────────────
  const [scanHistoryResult, whoisResult] = await Promise.allSettled([
    fetchUrlScanHistory(ctx, params.account_id, alertDetails.domain, params.scan_result_limit ?? 5),
    fetchWhois(ctx, params.account_id, alertDetails.domain),
  ]);

  const degraded: string[] = [];
  const scanHistoryData = scanHistoryResult.status === "fulfilled"
    ? scanHistoryResult.value
    : { tasks: [] as UrlScanTask[] };
  if (scanHistoryResult.status === "rejected") degraded.push("UrlScanner");

  const whoisData = whoisResult.status === "fulfilled"
    ? whoisResult.value
    : null;
  if (whoisResult.status === "rejected") degraded.push("WHOIS");

  // ── Step 3: t2 — derive latestScan ───────────────────────────
  const tasks = scanHistoryData?.tasks ?? [];
  const latestScan = deriveLatestScan(tasks);

  // ── Step 4: c3 conditional — fetch scan detail ────────────────
  let scanEvidence: ScanEvidence | null = null;
  if (latestScan !== null) {
    const scanDetailResult = await fetchUrlScanDetail(ctx, params.account_id, latestScan.scanId);
    scanEvidence = deriveScanEvidence(scanDetailResult);
  }

  // ── Step 5: t4 — registrar info ───────────────────────────────
  const registrarInfo = deriveRegistrarInfo(whoisData);

  // ── Step 6: Format output ─────────────────────────────────────
  const contextLine = `Takedown evidence package for ${alertDetails.domain} — alert ${params.alert_id}`;
  const rawContent = [
    contextLine,
    "",
    formatBrandAlertSection(alertDetails),
    "",
    formatScanEvidenceSection(scanEvidence),
    "",
    formatWhoisSection(registrarInfo),
    "",
    formatTakedownSummary(alertDetails, scanEvidence, registrarInfo),
  ].join("\n");

  // ── Step 7: Apply token budget ────────────────────────────────
  const budget = getTokenBudget("concise", ctx.env);
  const { content, pagination } = enforceTokenBudget(rawContent, budget, 1, 1, 0);

  // ── Step 8: Hints ─────────────────────────────────────────────
  const hints: string[] = [
    "Logo match confidence score ranges from 0-100; scores above 80 indicate high-confidence brand impersonation",
    "Use the registrar abuse contact to submit a UDRP or DMCA takedown request to the domain registrar",
    "The screenshot URL and HAR data from the URL scan serve as forensic evidence for registrar and hosting provider submissions",
  ];

  if (scanEvidence !== null && scanEvidence.malicious === true) {
    hints.push(
      `URL scan confirmed malicious (verdict score: ${scanEvidence.verdictScore}) — include scan UUID ${scanEvidence.scanId} as forensic evidence in the takedown request`,
    );
  }
  if (registrarInfo.available === true && registrarInfo.abuseContact === "Not found") {
    hints.push(
      `No abuse contact found in WHOIS for registrar ${registrarInfo.registrar} — visit the registrar website directly to locate the abuse reporting form`,
    );
  }
  if (alertDetails.logoMatchScore >= 80) {
    hints.push(
      `Logo similarity score of ${alertDetails.logoMatchScore}% exceeds the 80% threshold — qualifies as strong brand impersonation evidence for takedown submission`,
    );
  }
  if (latestScan === null) {
    hints.push(
      "No prior URL scan found for this domain — consider triggering a new scan via the URL Scanner to gather screenshot and HAR forensic evidence before submitting takedown",
    );
  }
  if (degraded.length > 0) {
    hints.push(`Partial data: ${degraded.join(", ")} API(s) unavailable`);
  }

  return { content, hints, pagination };
};
